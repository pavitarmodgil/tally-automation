/**
 * Minimal XML tooling: escaping, a tiny element builder with stable pretty-printing,
 * and a small non-validating parser (used by the response parser and fake Tally).
 */

/** Characters XML 1.0 forbids (control chars other than tab, LF, CR). */
// eslint-disable-next-line no-control-regex
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

/** Escape text or attribute values: & < > " ' (legacy defect C5: "R&S Bakers"). */
export function escapeXml(value: string | number): string {
  return String(value)
    .replace(INVALID_XML_CHARS, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function unescapeXml(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, ent: string) => {
    switch (ent) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default: {
        const code = ent.startsWith("#x") ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : m;
      }
    }
  });
}

export interface XmlNode {
  tag: string;
  attrs?: Record<string, string> | undefined;
  /** A string child is text content (escaped on output). */
  children: Array<XmlNode | string>;
}

export function el(
  tag: string,
  content?: Array<XmlNode | string | null | undefined | false> | string | number,
  attrs?: Record<string, string>,
): XmlNode {
  const children =
    content === undefined
      ? []
      : Array.isArray(content)
        ? content.filter((c): c is XmlNode | string => c !== null && c !== undefined && c !== false)
        : [String(content)];
  return { tag, attrs, children };
}

function openTag(node: XmlNode): string {
  const attrs = Object.entries(node.attrs ?? {})
    .map(([k, v]) => ` ${k}="${escapeXml(v)}"`)
    .join("");
  return `<${node.tag}${attrs}>`;
}

/** Pretty-print with one-space indentation (the shape of the legacy, Tally-verified XML). */
export function serializeXml(node: XmlNode, depth = 0): string {
  const pad = " ".repeat(depth);
  const onlyText = node.children.every((c) => typeof c === "string");
  if (onlyText) {
    const text = node.children.map((c) => escapeXml(c as string)).join("");
    return `${pad}${openTag(node)}${text}</${node.tag}>`;
  }
  const inner = node.children
    .map((c) => (typeof c === "string" ? `${pad} ${escapeXml(c)}` : serializeXml(c, depth + 1)))
    .join("\n");
  return `${pad}${openTag(node)}\n${inner}\n${pad}</${node.tag}>`;
}

// ── Parser ───────────────────────────────────────────────────────────────────

export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  /** Concatenated direct text content, unescaped and trimmed. */
  text: string;
}

export class XmlParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XmlParseError";
  }
}

const NAME = /[A-Za-z_:][\w.:-]*/y;

const BOM = String.fromCharCode(0xfeff);

/** Parse an XML document into an element tree. Throws XmlParseError on malformed input. */
export function parseXml(input: string): XmlElement {
  const src = input.startsWith(BOM) ? input.slice(1) : input;
  let pos = 0;
  const root: XmlElement = { name: "#document", attrs: {}, children: [], text: "" };
  const stack: XmlElement[] = [root];
  const texts: string[][] = [[]];

  const fail = (msg: string): never => {
    throw new XmlParseError(`${msg} at offset ${pos}`);
  };

  while (pos < src.length) {
    const lt = src.indexOf("<", pos);
    if (lt < 0) {
      texts[texts.length - 1]?.push(src.slice(pos));
      break;
    }
    if (lt > pos) texts[texts.length - 1]?.push(src.slice(pos, lt));
    pos = lt;
    if (src.startsWith("<?", pos)) {
      const end = src.indexOf("?>", pos);
      if (end < 0) fail("unterminated processing instruction");
      pos = end + 2;
    } else if (src.startsWith("<!--", pos)) {
      const end = src.indexOf("-->", pos);
      if (end < 0) fail("unterminated comment");
      pos = end + 3;
    } else if (src.startsWith("<![CDATA[", pos)) {
      const end = src.indexOf("]]>", pos);
      if (end < 0) fail("unterminated CDATA");
      // Keep CDATA verbatim (escaped so the later unescape restores it).
      texts[texts.length - 1]?.push(escapeXml(src.slice(pos + 9, end)));
      pos = end + 3;
    } else if (src.startsWith("<!", pos)) {
      const end = src.indexOf(">", pos);
      if (end < 0) fail("unterminated declaration");
      pos = end + 1;
    } else if (src.startsWith("</", pos)) {
      pos += 2;
      NAME.lastIndex = pos;
      const m = NAME.exec(src);
      if (!m) fail("bad closing tag");
      const name = (m as RegExpExecArray)[0];
      pos = NAME.lastIndex;
      const end = src.indexOf(">", pos);
      if (end < 0) fail("unterminated closing tag");
      pos = end + 1;
      const current = stack.pop();
      const t = texts.pop() ?? [];
      if (!current || current === root || current.name !== name) {
        fail(`mismatched closing tag </${name}>`);
      }
      (current as XmlElement).text = unescapeXml(t.join("")).trim();
    } else {
      pos += 1;
      NAME.lastIndex = pos;
      const m = NAME.exec(src);
      if (!m) fail("bad tag name");
      const el: XmlElement = { name: (m as RegExpExecArray)[0], attrs: {}, children: [], text: "" };
      pos = NAME.lastIndex;
      // Attributes
      for (;;) {
        while (/\s/.test(src[pos] ?? "")) pos++;
        if (src.startsWith("/>", pos)) {
          pos += 2;
          stack[stack.length - 1]?.children.push(el);
          break;
        }
        if (src[pos] === ">") {
          pos += 1;
          stack[stack.length - 1]?.children.push(el);
          stack.push(el);
          texts.push([]);
          break;
        }
        NAME.lastIndex = pos;
        const a = NAME.exec(src);
        if (!a) fail("bad attribute");
        pos = NAME.lastIndex;
        while (/\s/.test(src[pos] ?? "")) pos++;
        if (src[pos] !== "=") fail("expected = after attribute name");
        pos++;
        while (/\s/.test(src[pos] ?? "")) pos++;
        const quote = src[pos];
        if (quote !== '"' && quote !== "'") fail("expected quoted attribute value");
        const close = src.indexOf(quote as string, pos + 1);
        if (close < 0) fail("unterminated attribute value");
        el.attrs[(a as RegExpExecArray)[0]] = unescapeXml(src.slice(pos + 1, close));
        pos = close + 1;
      }
    }
  }
  if (stack.length !== 1) fail(`unclosed element <${stack[stack.length - 1]?.name}>`);
  const top = root.children.filter(Boolean);
  if (top.length !== 1) fail("document must have exactly one root element");
  return top[0] as XmlElement;
}

/** Depth-first search for elements by name. */
export function findAll(root: XmlElement, name: string): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (e: XmlElement) => {
    if (e.name === name) out.push(e);
    for (const c of e.children) walk(c);
  };
  walk(root);
  return out;
}

export function findFirst(root: XmlElement, name: string): XmlElement | undefined {
  return findAll(root, name)[0];
}

export function childText(e: XmlElement, name: string): string | undefined {
  return e.children.find((c) => c.name === name)?.text;
}
