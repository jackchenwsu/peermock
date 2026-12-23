// Just enough DOM for react-dom/client to mount and update a page without a browser.
class Node {
  parentNode: Element | null = null
  constructor(readonly nodeType: number, readonly nodeName: string, public nodeValue: string | null = null) {}
  get ownerDocument() { return document }
  addEventListener() {}
  removeEventListener() {}
}

export class Element extends Node {
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  style = {}
  childNodes: Node[] = []
  attributes = new Map<string, string>()
  value = ''
  name = ''
  constructor(readonly tagName: string) { super(1, tagName) }
  get firstChild() { return this.childNodes[0] ?? null }
  set textContent(text: string) {
    this.childNodes = []
    if (text) this.appendChild(new Node(3, '#text', text))
  }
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

const document = Object.assign(new Node(9, '#document'), {
  activeElement: null,
  createElement: (tag: string) => new Element(tag.toUpperCase()),
  createTextNode: (text: string) => new Node(3, '#text', text),
})

export function installDom() {
  const window = {
    document, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {},
    // Next.js schedules link prefetching here. Nothing in these tests needs it.
    setTimeout: () => 0,
  }
  Object.assign(document, { defaultView: window })
  Object.assign(globalThis, { window, self: window, document })
  return new Element('DIV')
}
