/**
 * Lightweight unified XML parsing adapter for MindMap importers.
 *
 * - Browser: uses native `DOMParser` (zero extra bundle weight).
 * - Node CLI / tests: inject `fast-xml-parser` (`preserveOrder: true`) via `setNodeXmlParser`.
 */

export interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  text: string;
  children: XmlNode[];
}

export type XmlParserFn = (xml: string) => XmlNode;

let customXmlParser: XmlParserFn | null = null;

/** Registers a custom XML parser (for Node CLI injecting `fast-xml-parser`). */
export function setNodeXmlParser(fn: XmlParserFn | null): void {
  customXmlParser = fn;
}

function domElementToXmlNode(el: Element): XmlNode {
  const attrs: Record<string, string> = {};
  for (let i = 0; i < el.attributes.length; i += 1) {
    const attr = el.attributes[i];
    if (attr) {
      attrs[attr.name] = attr.value;
    }
  }

  let text = "";
  const children: XmlNode[] = [];
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const child = el.childNodes[i];
    if (!child) continue;
    if (child.nodeType === 3 || child.nodeType === 4) {
      text += child.nodeValue ?? "";
    } else if (child.nodeType === 1) {
      children.push(domElementToXmlNode(child as Element));
    }
  }

  return {
    tag: el.tagName,
    attrs,
    text,
    children,
  };
}

/** Converts `fast-xml-parser` (`preserveOrder: true`) output into an `XmlNode`. */
export function fastXmlOrderToXmlNode(ordered: unknown[]): XmlNode {
  if (!Array.isArray(ordered)) {
    throw new Error("Invalid fast-xml-parser output: expected an array.");
  }

  const convertEntry = (entry: Record<string, unknown>): XmlNode | null => {
    const keys = Object.keys(entry);
    const tag = keys.find(k => k !== ":@" && k !== "#text" && k !== "#cdata" && k !== "#comment");
    if (!tag || tag.startsWith("?") || tag.startsWith("!")) {
      return null;
    }

    const rawAttrs = entry[":@"] as Record<string, unknown> | undefined;
    const attrs: Record<string, string> = {};
    if (rawAttrs && typeof rawAttrs === "object") {
      for (const [k, v] of Object.entries(rawAttrs)) {
        const cleanKey = k.startsWith("@_") ? k.slice(2) : k;
        attrs[cleanKey] = v == null ? "" : String(v);
      }
    }

    let text = "";
    const children: XmlNode[] = [];
    const inner = entry[tag];
    if (Array.isArray(inner)) {
      for (const item of inner) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        if ("#text" in rec) {
          text += rec["#text"] == null ? "" : String(rec["#text"]);
        } else if ("#cdata" in rec) {
          const cdata = rec["#cdata"];
          if (Array.isArray(cdata)) {
            for (const c of cdata) {
              if (c && typeof c === "object" && "#text" in c) {
                text += String((c as Record<string, unknown>)["#text"] ?? "");
              }
            }
          } else if (cdata != null) {
            text += String(cdata);
          }
        } else {
          const childNode = convertEntry(rec);
          if (childNode) {
            children.push(childNode);
          }
        }
      }
    }

    return { tag, attrs, text, children };
  };

  for (const item of ordered) {
    if (!item || typeof item !== "object") continue;
    const node = convertEntry(item as Record<string, unknown>);
    if (node) return node;
  }

  throw new Error("XML document is missing a root element.");
}

/** Parses an XML string into an `XmlNode`. */
export function parseXml(xml: string): XmlNode {
  const cleaned = xml.replace(/^\uFEFF/, "").trim();
  if (!cleaned) {
    throw new Error("XML content is empty.");
  }

  if (customXmlParser) {
    return customXmlParser(cleaned);
  }

  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(cleaned, "text/xml");
    const parseErr = doc.getElementsByTagName("parsererror")[0];
    if (parseErr) {
      throw new Error(`XML parse error: ${parseErr.textContent?.trim() || "syntax error"}`);
    }
    if (!doc.documentElement) {
      throw new Error("XML document is missing a root element.");
    }
    return domElementToXmlNode(doc.documentElement);
  }

  throw new Error(
    "DOMParser is unavailable in this environment; register an XML parser via setNodeXmlParser()."
  );
}

/** Matches tag name with optional namespace prefix stripping. */
export function matchTag(node: XmlNode, tagName: string): boolean {
  if (node.tag === tagName) return true;
  const idx = node.tag.indexOf(":");
  if (idx !== -1 && node.tag.slice(idx + 1) === tagName) {
    return true;
  }
  return false;
}

export function findChild(node: XmlNode, tagName: string): XmlNode | undefined {
  return node.children.find(child => matchTag(child, tagName));
}

export function findChildren(node: XmlNode, tagName: string): XmlNode[] {
  return node.children.filter(child => matchTag(child, tagName));
}

export function getAttr(node: XmlNode, name: string): string | undefined {
  if (name in node.attrs) return node.attrs[name];
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(node.attrs)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

/** Recursively extracts plain text from richcontent / XHTML XML fragments. */
export function getInnerText(node: XmlNode): string {
  const parts: string[] = [];
  const walk = (cur: XmlNode): void => {
    const t = cur.text.replace(/\s+/g, " ");
    if (t.trim()) {
      parts.push(t.trim());
    }
    for (const child of cur.children) {
      walk(child);
    }
    if ((matchTag(cur, "p") || matchTag(cur, "br") || matchTag(cur, "li")) && parts.length > 0) {
      parts.push("\n");
    }
  };
  walk(node);
  return parts
    .join(" ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
