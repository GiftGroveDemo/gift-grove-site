// A tiny stand-in document for the shared screens (src/screens.js): built
// HTML parsed into a tree of elements with just what screens.js and live.js
// use (querySelector[All] by tag and attributes, get/setAttribute, hidden,
// disabled, value, dataset, textContent and innerHTML). No packages.
import { decode } from './helpers.js';

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const TOKEN_RE = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*\/?>|[^<]+/gi;
const ATTR_RE = /([^\s=>]+)(?:="([^"]*)")?/g;
const escText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => escText(s).replace(/"/g, '&quot;');

class TextNode {
  constructor(text) {
    this.text = text;
  }
}

class Element {
  constructor(tag, attrs = new Map()) {
    this.tag = tag.toLowerCase();
    this.attrs = attrs;
    this.children = [];
    const el = this;
    this.dataset = new Proxy({}, {
      get: (t, prop) => el.getAttribute(`data-${String(prop).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`) ?? undefined,
      set: (t, prop, v) => {
        el.setAttribute(`data-${String(prop).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, String(v));
        return true;
      },
    });
  }

  getAttribute(name) {
    return this.attrs.has(name) ? this.attrs.get(name) : null;
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }

  get hidden() { return this.attrs.has('hidden'); }

  set hidden(on) {
    if (on) this.attrs.set('hidden', '');
    else this.attrs.delete('hidden');
  }

  get disabled() { return this.attrs.has('disabled'); }

  set disabled(on) {
    if (on) this.attrs.set('disabled', '');
    else this.attrs.delete('disabled');
  }

  get value() { return this.tag === 'textarea' ? this.textContent : this.getAttribute('value') ?? ''; }

  set value(v) {
    if (this.tag === 'textarea') this.textContent = v;
    else this.setAttribute('value', v);
  }

  // Only the elements under this one, in document order.
  get elements() {
    return this.children.filter((c) => c instanceof Element).flatMap((c) => [c, ...c.elements]);
  }

  get textContent() {
    return this.children.map((c) => (c instanceof TextNode ? c.text : c.textContent)).join('');
  }

  set textContent(v) {
    this.children = [new TextNode(String(v))];
  }

  get innerHTML() {
    return this.children.map(serialize).join('');
  }

  set innerHTML(html) {
    this.children = parse(html);
  }

  querySelectorAll(selector) {
    const match = matcher(selector);
    return this.elements.filter(match);
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function serialize(node) {
  if (node instanceof TextNode) return escText(node.text);
  const attrs = [...node.attrs].map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${escAttr(v)}"`)).join('');
  if (VOID.has(node.tag)) return `<${node.tag}${attrs}>`;
  return `<${node.tag}${attrs}>${node.children.map(serialize).join('')}</${node.tag}>`;
}

// HTML -> a list of nodes. Good enough for the pages this repo builds.
export function parse(html) {
  const root = new Element('#root');
  const stack = [root];
  for (const m of html.matchAll(TOKEN_RE)) {
    const top = stack[stack.length - 1];
    if (m[0].startsWith('<!')) continue;
    if (m[2] === undefined) {
      top.children.push(new TextNode(decode(m[0])));
      continue;
    }
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const at = stack.map((e) => e.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
      continue;
    }
    const attrs = new Map();
    for (const a of (m[3] ?? '').matchAll(ATTR_RE)) attrs.set(a[1].toLowerCase(), a[2] === undefined ? '' : decode(a[2]));
    const el = new Element(tag, attrs);
    top.children.push(el);
    if (!VOID.has(tag)) stack.push(el);
  }
  return root.children;
}

// 'a', '[data-x]', '[data-x="y"]', 'input[name="page"]' and the like.
function matcher(selector) {
  const m = /^([a-z][a-z0-9]*)?((?:\[[^\]]+\])*)$/i.exec(selector.trim());
  if (!m) throw new Error(`fakeDom: unsupported selector ${selector}`);
  const tag = m[1]?.toLowerCase();
  const parts = [...m[2].matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)].map((p) => [p[1], p[2]]);
  return (el) => (!tag || el.tag === tag) &&
    parts.every(([name, value]) => (value === undefined ? el.attrs.has(name) : el.getAttribute(name) === value));
}

// A built page as a document: { title, location, querySelector[All], body }.
export function fakeDocument(html, { search = '' } = {}) {
  const body = new Element('body');
  body.children = parse(/<body>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html);
  return {
    title: decode(/<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? ''),
    location: { search },
    body,
    querySelectorAll: (s) => body.querySelectorAll(s),
    querySelector: (s) => body.querySelector(s),
  };
}

// The visible text of an element (or a document's body), as a reader sees
// it: a space between elements, spaces collapsed.
const spaced = (node) => (node instanceof TextNode ? node.text : ` ${node.children.map(spaced).join('')} `);
export const textOf = (el) => spaced(el.body ?? el).replace(/\s+/g, ' ').trim();

// The <a> whose visible text is exactly label.
export function linkNamed(root, label) {
  return root.querySelectorAll('a').find((a) => textOf(a) === label) ?? null;
}

// A form's [name, value] pairs, as FormData would give them: checked radios
// only, a select's selected option (or its first).
export function formEntries(form) {
  const out = [];
  for (const el of form.elements) {
    const name = el.getAttribute('name');
    if (!name) continue;
    if (el.tag === 'input') {
      const type = el.getAttribute('type') ?? 'text';
      if (type === 'file') continue;
      if ((type === 'radio' || type === 'checkbox') && !el.attrs.has('checked')) continue;
      out.push([name, el.value]);
    } else if (el.tag === 'textarea') {
      out.push([name, el.value]);
    } else if (el.tag === 'select') {
      const options = el.querySelectorAll('option');
      const chosen = options.find((o) => o.attrs.has('selected')) ?? options[0];
      out.push([name, chosen ? chosen.getAttribute('value') ?? chosen.textContent : '']);
    }
  }
  return out;
}

// Checks the radio called name with this value, and unchecks the others.
export function checkRadio(form, name, value) {
  for (const r of form.querySelectorAll(`input[name="${name}"]`)) {
    if (r.getAttribute('value') === value) r.setAttribute('checked', '');
    else r.attrs.delete('checked');
  }
}

export { Element };
