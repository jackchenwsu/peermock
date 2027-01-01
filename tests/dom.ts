// Just enough DOM for react-dom/client to mount and update a page without a browser.
class Node {
  parentNode: Element | null = null
  constructor(readonly nodeType: number, readonly nodeName: string, public nodeValue: string | null = null) {}
  get ownerDocument() { return document }
  addEventListener(_type: string, _listener: Listener, _options?: unknown) {}
  removeEventListener() {}
}

type Listener = (event: object) => void

export class Element extends Node {
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  style = {}
  childNodes: Node[] = []
  attributes = new Map<string, string>()
  listeners: { type: string; capture: boolean; listener: Listener }[] = []
  value = ''
  name = ''
  constructor(readonly tagName: string) { super(1, tagName) }
  get firstChild() { return this.childNodes[0] ?? null }
  set textContent(text: string) {
    this.childNodes = []
    if (text) this.appendChild(new Node(3, '#text', text))
  }
  get text(): string {
    return this.childNodes.map((child) => child instanceof Element ? child.text : child.nodeValue).join('')
  }
  addEventListener(type: string, listener: Listener, options?: boolean | { capture?: boolean }) {
    this.listeners.push({ type, listener, capture: typeof options === 'object' ? !!options.capture : !!options })
  }
  // React listens on the root container, so walk up to it as a bubbling event would.
  dispatch(type: string, init: object = {}) {
    const path: Element[] = []
    for (let node: Element | null = this; node; node = node.parentNode) path.push(node)
    let stopped = false
    const event = {
      type, target: this, bubbles: true, timeStamp: 0, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true }, stopPropagation() { stopped = true }, ...init,
    }
    for (const capture of [true, false]) {
      for (const node of capture ? [...path].reverse() : path) {
        if (stopped) break
        for (const item of node.listeners) if (item.type === type && item.capture === capture) item.listener(event)
      }
    }
    return !event.defaultPrevented
  }
  dispatchEvent(event: Event) { return this.dispatch(event.type) }
  get elements() {
    return { namedItem: (name: string) => ['input', 'select', 'textarea'].flatMap((tag) => this.all(tag)).find((field) => (field.name || field.attributes.get('name')) === name) ?? null }
  }
  // Showing and hiding only. Focus, Escape, inertness and the top layer need a real browser.
  showModal() { this.setAttribute('open', '') }
  close() {
    if (!this.attributes.delete('open')) return
    this.dispatch('close')
  }
  focus() {}
  scrollIntoView() {}
  reset() {}
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)) }
  removeAttribute(name: string) { this.attributes.delete(name) }
  appendChild(child: Node) { return this.insertBefore(child, null) }
  insertBefore(child: Node, before: Node | null) {
    child.parentNode?.removeChild(child)
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child)
    child.parentNode = this
    return child
  }
  removeChild(child: Node) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1)
    child.parentNode = null
    return child
  }
  all(tag: string): Element[] {
    return this.childNodes.flatMap((child) => child instanceof Element
      ? [...(child.tagName === tag.toUpperCase() ? [child] : []), ...child.all(tag)] : [])
  }
}

// A textarea reports every line break as \n, whatever its default value holds.
class Textarea extends Element {
  constructor() {
    super('TEXTAREA')
    let value = ''
    let initial = ''
    Object.defineProperty(this, 'value', { get: () => value, set: (text: string) => { value = text.replace(/\r\n?/g, '\n') } })
    // React sets the default again when it renders. Typed text survives that.
    Object.defineProperty(this, 'defaultValue', { set: (text: string) => { if (text !== initial) this.value = initial = text } })
  }
  get form() {
    let node = this.parentNode
    while (node && node.tagName !== 'FORM') node = node.parentNode
    return node
  }
}

class Details extends Element {
  constructor() { super('DETAILS') }
  get open() { return this.attributes.has('open') }
  set open(open: boolean) { if (open) this.setAttribute('open', ''); else this.removeAttribute('open') }
}

class Option extends Element {
  selected = false
  constructor() {
    super('OPTION')
    Object.defineProperty(this, 'value', { get: () => this.attributes.get('value') ?? '', set: (value: string) => { this.setAttribute('value', value) } })
  }
}

class Select extends Element {
  multiple = false
  constructor() {
    super('SELECT')
    Object.defineProperty(this, 'value', {
      get: () => this.options.find((option) => option.selected)?.value ?? '',
      set: (value: string) => { for (const option of this.options ?? []) option.selected = option.value === value },
    })
  }
  get options() { return this.all('option') as Option[] }
}

const elements: Record<string, new () => Element> = { details: Details, textarea: Textarea, option: Option, select: Select }

const document = Object.assign(new Node(9, '#document'), {
  activeElement: null,
  // Tells React that this document supports input events.
  oninput: null,
  createElement: (tag: string) => elements[tag] ? new elements[tag]() : new Element(tag.toUpperCase()),
  createTextNode: (text: string) => new Node(3, '#text', text),
  // No page is there before React renders.
  getElementById: () => null,
})

// React reads a submitted form through FormData, which Node only creates empty.
class FormDataOfForm extends FormData {
  constructor(form?: Element) {
    super()
    for (const tag of ['input', 'select', 'textarea']) {
      for (const field of form?.all(tag) ?? []) {
        const values = field instanceof Select && field.multiple ? field.options.filter((option) => option.selected).map((option) => option.value) : [field.value]
        for (const value of values) this.append(field.name || field.attributes.get('name')!, value)
      }
    }
  }
}

export function installDom() {
  const window = {
    document, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {},
    // Next.js schedules link prefetching here. Nothing in these tests needs it.
    setTimeout: () => 0,
    location: { search: '' }, history: { pushState() {}, replaceState() {} }, scrollTo() {},
  }
  Object.assign(document, { defaultView: window })
  // An open channel keeps the test running. The auth client and the member guard open one when there is a window.
  Reflect.deleteProperty(globalThis, 'BroadcastChannel')
  Object.assign(globalThis, { window, self: window, document, FormData: FormDataOfForm })
  return new Element('DIV')
}
