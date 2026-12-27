import { WorkbenchError } from '../../contracts/index.js'

/**
 * 面向 OOXML 的极小 XML 读取器：只要元素、属性、文本。
 * 不校验 DTD、不做命名空间解析（本地名按最后一个冒号截取），不支持外部实体；
 * 遇到不合法结构直接抛 SUMMARY_INVALID，不尝试“尽量猜”。
 */

export interface XmlElement {
  name: string
  local: string
  attrs: Record<string, string>
  children: XmlElement[]
  /** 直接子文本（已解码实体）。 */
  text: string
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

function invalidXml(message: string): never {
  throw new WorkbenchError('SUMMARY_INVALID', `工作簿 XML 无效：${message}`)
}

export function decodeXmlText(raw: string): string {
  if (!raw.includes('&')) return raw
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const hex = body[1] === 'x' || body[1] === 'X'
      const code = hex ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10)
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return whole
      try {
        return String.fromCodePoint(code)
      } catch {
        return whole
      }
    }
    return NAMED_ENTITIES[body] ?? whole
  })
}

interface MutableElement {
  name: string
  local: string
  attrs: Record<string, string>
  children: XmlElement[]
  text: string
}

function localName(name: string): string {
  const colon = name.indexOf(':')
  return colon >= 0 ? name.slice(colon + 1) : name
}

export function parseXml(source: string): XmlElement {
  const xml = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source
  const root: MutableElement = { name: '#document', local: '#document', attrs: {}, children: [], text: '' }
  const stack: MutableElement[] = [root]
  let i = 0
  let sawElement = false

  while (i < xml.length) {
    const current = stack[stack.length - 1]
    const lt = xml.indexOf('<', i)
    if (lt < 0) {
      const trailing = xml.slice(i)
      if (stack.length > 1) current.text += decodeXmlText(trailing)
      else if (trailing.trim() !== '') invalidXml('根元素之外出现多余文本。')
      break
    }
    if (lt > i) {
      const text = xml.slice(i, lt)
      if (stack.length > 1) current.text += decodeXmlText(text)
      else if (text.trim() !== '') invalidXml('根元素之外出现多余文本。')
    }

    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4)
      if (end < 0) invalidXml('注释未闭合。')
      i = end + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9)
      if (end < 0) invalidXml('CDATA 未闭合。')
      if (stack.length > 1) current.text += xml.slice(lt + 9, end)
      i = end + 3
      continue
    }
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2)
      if (end < 0) invalidXml('处理指令未闭合。')
      i = end + 2
      continue
    }
    if (xml.startsWith('<!', lt)) {
      // DOCTYPE 等；工作簿不使用内部子集，直接跳到对应的 > 即可。
      const end = xml.indexOf('>', lt + 2)
      if (end < 0) invalidXml('声明未闭合。')
      i = end + 1
      continue
    }
    if (xml.startsWith('</', lt)) {
      const end = xml.indexOf('>', lt + 2)
      if (end < 0) invalidXml('结束标签未闭合。')
      const name = xml.slice(lt + 2, end).trim()
      if (stack.length <= 1) invalidXml(`出现多余的结束标签 </${name}>。`)
      const open = stack.pop() as MutableElement
      if (open.name !== name) invalidXml(`标签 <${open.name}> 与 </${name}> 不匹配。`)
      i = end + 1
      continue
    }

    // 开始标签：找到标签外（引号外）的 '>'。
    let end = -1
    let quote = ''
    for (let j = lt + 1; j < xml.length; j += 1) {
      const ch = xml[j]
      if (quote) {
        if (ch === quote) quote = ''
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        end = j
        break
      }
    }
    if (end < 0) invalidXml('开始标签未闭合。')
    let inner = xml.slice(lt + 1, end)
    let selfClosing = false
    if (inner.endsWith('/')) {
      selfClosing = true
      inner = inner.slice(0, -1)
    }
    const nameMatch = /^([^\s/>]+)/.exec(inner)
    if (!nameMatch) invalidXml('开始标签缺少名称。')
    const name = nameMatch[1]
    const attrs: Record<string, string> = {}
    let cursor = name.length
    while (cursor < inner.length) {
      while (cursor < inner.length && /\s/.test(inner[cursor])) cursor += 1
      if (cursor >= inner.length) break
      const attrMatch = /^([^\s=/>]+)/.exec(inner.slice(cursor))
      if (!attrMatch) invalidXml(`标签 <${name}> 的属性写法无效。`)
      const attrName = attrMatch[1]
      cursor += attrName.length
      while (cursor < inner.length && /\s/.test(inner[cursor])) cursor += 1
      if (inner[cursor] !== '=') invalidXml(`标签 <${name}> 的属性 ${attrName} 缺少 “=”。`)
      cursor += 1
      while (cursor < inner.length && /\s/.test(inner[cursor])) cursor += 1
      const quoteChar = inner[cursor]
      if (quoteChar !== '"' && quoteChar !== "'") invalidXml(`标签 <${name}> 的属性 ${attrName} 缺少引号。`)
      cursor += 1
      const closeQuote = inner.indexOf(quoteChar, cursor)
      if (closeQuote < 0) invalidXml(`标签 <${name}> 的属性 ${attrName} 引号未闭合。`)
      attrs[attrName] = decodeXmlText(inner.slice(cursor, closeQuote))
      cursor = closeQuote + 1
    }
    const element: MutableElement = { name, local: localName(name), attrs, children: [], text: '' }
    current.children.push(element)
    sawElement = true
    if (!selfClosing) stack.push(element)
    i = end + 1
  }

  if (stack.length !== 1) invalidXml(`元素 <${stack[stack.length - 1].name}> 未闭合。`)
  if (!sawElement) invalidXml('没有找到根元素。')
  return root
}

/** 按属性本地名取第一个值（例如 r:id 用 'id' 取）。 */
export function attribute(element: XmlElement, local: string): string | undefined {
  const direct = element.attrs[local]
  if (direct !== undefined) return direct
  for (const key of Object.keys(element.attrs)) {
    if (key.endsWith(`:${local}`)) return element.attrs[key]
  }
  return undefined
}

export function childElements(element: XmlElement, local: string): XmlElement[] {
  return element.children.filter((child) => child.local === local)
}

export function firstChild(element: XmlElement, local: string): XmlElement | undefined {
  return element.children.find((child) => child.local === local)
}

/** 深度优先查找所有指定本地名的后代（不含自身）。 */
export function descendants(element: XmlElement, local: string): XmlElement[] {
  const found: XmlElement[] = []
  const visit = (node: XmlElement): void => {
    for (const child of node.children) {
      if (child.local === local) found.push(child)
      visit(child)
    }
  }
  visit(element)
  return found
}

/**
 * 取一段“富文本/字符串项”里所有 <t> 的内容：共享字符串 <si>、内联字符串 <is> 通用。
 * 跳过日文注音 <rPh>，保留 <r><t> 各段顺序。
 */
export function collectTextRuns(container: XmlElement): string {
  const parts: string[] = []
  const visit = (node: XmlElement): void => {
    for (const child of node.children) {
      if (child.local === 'rPh' || child.local === 'phoneticPr') continue
      if (child.local === 't') {
        parts.push(child.text)
        continue
      }
      visit(child)
    }
  }
  visit(container)
  return parts.join('')
}
