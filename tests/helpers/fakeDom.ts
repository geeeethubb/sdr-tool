/**
 * Test helper (not a test): the smallest DOM that react-dom/client needs to mount, update and dispatch events to a
 * form-sized component tree in plain node (the suite has no jsdom). Elements, text, attributes, value/selected
 * properties, focus (document.activeElement), a simple selector matcher (tag, #id, .class, [attr], [attr=v], :not()),
 * capture/bubble event dispatch, and a window with location + history whose pushState/replaceState change the URL
 * without a hashchange — exactly what Next's router does on a soft navigation.
 *
 * Install it BEFORE react-dom/client is first imported (react-dom decides at import time whether it has a DOM), e.g.
 * from `await vi.hoisted(async () => (await import("./helpers/fakeDom")).installFakeDom("http://localhost/research"))`.
 */

const HTML_NS = "http://www.w3.org/1999/xhtml";

type Listener = { fn: EventListenerOrEventListenerObject; capture: boolean };

export class FakeEvent {
  target: FakeNode | null = null;
  currentTarget: FakeNode | null = null;
  eventPhase = 0;
  defaultPrevented = false;
  isTrusted = false;
  timeStamp = Date.now();
  bubbles: boolean;
  cancelable: boolean;
  stopped = false;
  constructor(
    public type: string,
    init: { bubbles?: boolean; cancelable?: boolean } = {},
  ) {
    this.bubbles = !!init.bubbles;
    this.cancelable = !!init.cancelable;
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation() {
    this.stopped = true;
  }
  stopImmediatePropagation() {
    this.stopped = true;
  }
}

export class FakeNode {
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  private listeners = new Map<string, Listener[]>();
  constructor(
    public nodeType: number,
    public nodeName: string,
    public ownerDocument: FakeDocument | null,
  ) {}
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling(): FakeNode | null {
    const p = this.parentNode;
    return p ? (p.childNodes[p.childNodes.indexOf(this) + 1] ?? null) : null;
  }
  get previousSibling(): FakeNode | null {
    const p = this.parentNode;
    return p ? (p.childNodes[p.childNodes.indexOf(this) - 1] ?? null) : null;
  }
  get parentElement(): FakeElement | null {
    return this.parentNode instanceof FakeElement ? this.parentNode : null;
  }
  appendChild<T extends FakeNode>(c: T): T {
    c.parentNode?.removeChild(c);
    this.childNodes.push(c);
    c.parentNode = this;
    return c;
  }
  insertBefore<T extends FakeNode>(c: T, ref: FakeNode | null): T {
    if (!ref) return this.appendChild(c);
    c.parentNode?.removeChild(c);
    this.childNodes.splice(this.childNodes.indexOf(ref), 0, c);
    c.parentNode = this;
    return c;
  }
  removeChild<T extends FakeNode>(c: T): T {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) this.childNodes.splice(i, 1);
    c.parentNode = null;
    return c;
  }
  contains(n: FakeNode | null): boolean {
    for (let x = n; x; x = x.parentNode) if (x === this) return true;
    return false;
  }
  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(v: string | null) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (v) this.appendChild(this.doc().createTextNode(String(v)));
  }
  protected doc(): FakeDocument {
    return (this.ownerDocument ?? this) as FakeDocument;
  }
  addEventListener(type: string, fn: EventListenerOrEventListenerObject | null, opts?: boolean | { capture?: boolean }) {
    if (!fn) return;
    const capture = typeof opts === "boolean" ? opts : !!opts?.capture;
    const list = this.listeners.get(type) ?? [];
    if (!list.some((l) => l.fn === fn && l.capture === capture)) list.push({ fn, capture });
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, fn: EventListenerOrEventListenerObject | null, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === "boolean" ? opts : !!opts?.capture;
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((l) => !(l.fn === fn && l.capture === capture)),
    );
  }
  private fire(ev: FakeEvent, capture: boolean | null) {
    for (const l of [...(this.listeners.get(ev.type) ?? [])]) {
      if (capture !== null && l.capture !== capture) continue;
      ev.currentTarget = this;
      if (typeof l.fn === "function") l.fn(ev as unknown as Event);
      else l.fn.handleEvent(ev as unknown as Event);
    }
  }
  /** Capture from the document down, the target, then bubble back up (when the event bubbles). */
  dispatchEvent(ev: FakeEvent): boolean {
    ev.target = this;
    const path: FakeNode[] = [];
    for (let p = this.parentNode; p; p = p.parentNode) path.push(p);
    ev.eventPhase = 1;
    for (const n of [...path].reverse()) {
      if (ev.stopped) break;
      n.fire(ev, true);
    }
    ev.eventPhase = 2;
    if (!ev.stopped) this.fire(ev, null);
    ev.eventPhase = 3;
    if (ev.bubbles) {
      for (const n of path) {
        if (ev.stopped) break;
        n.fire(ev, false);
      }
    }
    ev.currentTarget = null;
    return !ev.defaultPrevented;
  }
}

export class FakeText extends FakeNode {
  constructor(
    public nodeValue: string,
    doc: FakeDocument,
  ) {
    super(3, "#text", doc);
  }
  get data() {
    return this.nodeValue;
  }
  set data(v: string) {
    this.nodeValue = v;
  }
  override get textContent(): string {
    return this.nodeValue;
  }
  override set textContent(v: string | null) {
    this.nodeValue = v ?? "";
  }
}

/** One compound selector (no combinators): tag, #id, .class, [attr], [attr=value], :not(compound). */
function matchesCompound(el: FakeElement, sel: string): boolean {
  const nots: string[] = [];
  const rest = sel.trim().replace(/:not\(([^()]*)\)/g, (_m, inner: string) => {
    nots.push(inner);
    return "";
  });
  if (/\s/.test(rest.replace(/\[[^\]]*\]/g, ""))) throw new Error(`fakeDom: combinators are not supported (${sel})`);
  const tag = /^[a-zA-Z][\w-]*/.exec(rest)?.[0];
  if (tag && el.localName !== tag.toLowerCase()) return false;
  const bare = rest.replace(/\[[^\]]*\]/g, "");
  for (const m of bare.matchAll(/#([\w-]+)/g)) if (el.getAttribute("id") !== m[1]) return false;
  for (const m of bare.matchAll(/\.([\w-]+)/g)) if (!(el.getAttribute("class") ?? "").split(/\s+/).includes(m[1])) return false;
  for (const m of rest.matchAll(/\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]/g)) {
    const v = el.getAttribute(m[1]);
    if (v === null) return false;
    if (m[2] !== undefined && v !== m[2]) return false;
  }
  return !nots.some((n) => matchesCompound(el, n));
}

export class FakeElement extends FakeNode {
  readonly attrs = new Map<string, string>();
  readonly style: Record<string, unknown> & { setProperty(k: string, v: string): void; removeProperty(k: string): void };
  readonly tagName: string;
  readonly localName: string;
  scrollTop = 0;
  scrollLeft = 0;
  constructor(
    tag: string,
    doc: FakeDocument,
    public namespaceURI: string = HTML_NS,
  ) {
    super(1, namespaceURI === HTML_NS ? tag.toUpperCase() : tag, doc);
    this.tagName = this.nodeName;
    this.localName = tag.toLowerCase();
    const style: Record<string, unknown> = {};
    this.style = Object.assign(style, {
      setProperty: (k: string, v: string) => void (style[k] = v),
      removeProperty: (k: string) => void delete style[k],
    });
  }
  private key(k: string) {
    return this.namespaceURI === HTML_NS ? k.toLowerCase() : k;
  }
  setAttribute(k: string, v: unknown) {
    this.attrs.set(this.key(k), String(v));
  }
  setAttributeNS(_ns: string | null, k: string, v: unknown) {
    this.setAttribute(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(this.key(k)) ?? null;
  }
  hasAttribute(k: string) {
    return this.attrs.has(this.key(k));
  }
  removeAttribute(k: string) {
    this.attrs.delete(this.key(k));
  }
  removeAttributeNS(_ns: string | null, k: string) {
    this.removeAttribute(k);
  }
  get id() {
    return this.getAttribute("id") ?? "";
  }
  get children(): FakeElement[] {
    return this.childNodes.filter((c): c is FakeElement => c instanceof FakeElement);
  }
  focus() {
    this.doc().activeElement = this;
  }
  blur() {
    const d = this.doc();
    if (d.activeElement === this) d.activeElement = d.body;
  }
  scrollIntoView() {
    this.doc().scrolledTo.push(this);
  }
  getBoundingClientRect() {
    return { top: 200, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
  }
  matches(sel: string): boolean {
    return sel.split(",").some((s) => matchesCompound(this, s));
  }
  closest(sel: string): FakeElement | null {
    for (let p: FakeElement | null = this; p; p = p.parentElement) if (p.matches(sel)) return p;
    return null;
  }
  /** Every element below this one, in document order. */
  descendants(): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (n: FakeNode) => {
      for (const c of n.childNodes) {
        if (c instanceof FakeElement) {
          out.push(c);
          walk(c);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelectorAll(sel: string): FakeElement[] {
    return this.descendants().filter((e) => e.matches(sel));
  }
  querySelector(sel: string): FakeElement | null {
    return this.descendants().find((e) => e.matches(sel)) ?? null;
  }
}

/** <input> / <textarea>: value is a property, as in the browser (React writes it, the test reads it). */
export class FakeInput extends FakeElement {
  value = "";
  defaultValue = "";
  checked = false;
  defaultChecked = false;
  name = "";
}

export class FakeOption extends FakeElement {
  defaultSelected = false;
  disabled = false;
  private sel = false;
  get value(): string {
    return this.getAttribute("value") ?? this.textContent;
  }
  get selected() {
    return this.sel;
  }
  set selected(v: boolean) {
    this.sel = v;
    const select = this.closest("select") as FakeSelect | null;
    if (v && select && !select.multiple) for (const o of select.options) if (o !== this) o.sel = false;
  }
}

export class FakeSelect extends FakeElement {
  multiple = false;
  get options(): FakeOption[] {
    return this.descendants().filter((e): e is FakeOption => e instanceof FakeOption);
  }
  get value(): string {
    const opts = this.options;
    return (opts.find((o) => o.selected) ?? opts[0])?.value ?? "";
  }
}

export class FakeDocument extends FakeNode {
  readonly documentElement: FakeElement;
  readonly head: FakeElement;
  readonly body: FakeElement;
  activeElement: FakeElement;
  defaultView: unknown = null;
  /** Elements scrollIntoView() was called on, in order. */
  scrolledTo: FakeElement[] = [];
  constructor() {
    super(9, "#document", null);
    this.documentElement = this.appendChild(this.createElement("html"));
    this.head = this.documentElement.appendChild(this.createElement("head"));
    this.body = this.documentElement.appendChild(this.createElement("body"));
    this.activeElement = this.body;
  }
  createElement(tag: string): FakeElement {
    switch (tag.toLowerCase()) {
      case "input":
      case "textarea":
        return new FakeInput(tag, this);
      case "select":
        return new FakeSelect(tag, this);
      case "option":
        return new FakeOption(tag, this);
      default:
        return new FakeElement(tag, this);
    }
  }
  createElementNS(ns: string | null, tag: string): FakeElement {
    return ns === HTML_NS || !ns ? this.createElement(tag) : new FakeElement(tag, this, ns);
  }
  createTextNode(text: string): FakeText {
    return new FakeText(String(text), this);
  }
  createComment(text: string): FakeNode {
    const c = new FakeNode(8, "#comment", this);
    (c as FakeNode & { data: string }).data = text;
    return c;
  }
  getElementById(id: string): FakeElement | null {
    return this.documentElement.descendants().find((e) => e.id === id) ?? null;
  }
  querySelector(sel: string) {
    return this.documentElement.querySelector(sel);
  }
  querySelectorAll(sel: string) {
    return this.documentElement.querySelectorAll(sel);
  }
}

export interface FakeDom {
  document: FakeDocument;
  window: Record<string, unknown> & { location: URL };
  /**
   * A Next-style client navigation: history.pushState / replaceState to `url` — the URL (search and hash) changes, no
   * hashchange or popstate fires, and every `onNavigate` subscriber (the next/navigation test double) is told.
   */
  navigate(url: string, mode?: "push" | "replace"): void;
  /** Subscribe to navigations (for a useSearchParams test double). */
  onNavigate(fn: () => void): () => void;
  /** Every URL navigated to, in order. */
  history: string[];
}

/** Install window / document / getComputedStyle on globalThis for `href`. Returns the handles a test drives. */
export function installFakeDom(href: string): FakeDom {
  const document = new FakeDocument();
  const listeners = new Set<() => void>();
  const visited: string[] = [];
  const location = new URL(href);
  const winEvents = new FakeNode(0, "#window", document);
  const go = (url: string | URL | null | undefined) => {
    if (url == null) return;
    location.href = new URL(String(url), location.href).href;
    visited.push(`${location.pathname}${location.search}${location.hash}`);
    listeners.forEach((l) => l());
  };
  class HTMLIFrameElement {}
  const history = {
    state: null as unknown,
    length: 1,
    pushState: (_s: unknown, _t: string, url?: string | URL | null) => go(url),
    replaceState: (_s: unknown, _t: string, url?: string | URL | null) => go(url),
    back() {},
    forward() {},
  };
  const window = {
    document,
    location,
    history,
    navigator: globalThis.navigator,
    HTMLIFrameElement,
    HTMLElement: FakeElement,
    Node: FakeNode,
    event: undefined,
    addEventListener: winEvents.addEventListener.bind(winEvents),
    removeEventListener: winEvents.removeEventListener.bind(winEvents),
    dispatchEvent: winEvents.dispatchEvent.bind(winEvents),
    scrollBy() {},
    scrollTo() {},
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    requestAnimationFrame: (cb: (t: number) => void) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  } as Record<string, unknown> & { location: URL };
  window.top = window;
  window.self = window;
  window.window = window;
  document.defaultView = window;
  const g = globalThis as Record<string, unknown>;
  g.window = window;
  g.document = document;
  g.getComputedStyle = window.getComputedStyle;
  g.HTMLIFrameElement = HTMLIFrameElement;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  return {
    document,
    window,
    navigate: (url, mode = "push") => (mode === "push" ? history.pushState : history.replaceState)(null, "", url),
    onNavigate(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    history: visited,
  } as FakeDom;
}
