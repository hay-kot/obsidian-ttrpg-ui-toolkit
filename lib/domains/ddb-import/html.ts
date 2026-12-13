/**
 * Zero-dependency HTML parser tailored for D&D Beyond compendium pages.
 * Handles HTML5 void tags, raw-text elements (`script`, `style`), implicit tag
 * closures (`<p>`, `<li>`, `<td>`, `<th>`, `<tr>`), and named/numeric entities.
 */

export type HtmlNode = HtmlElement | HtmlText;

export interface HtmlText {
  kind: "text";
  text: string;
}

export interface HtmlElement {
  kind: "element";
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
}

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title"]);

const BLOCK_CLOSES_P = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "div",
  "dl",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  minus: "−",
  times: "×",
  divide: "÷",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  hellip: "…",
  bull: "•",
  middot: "·",
  deg: "°",
  copy: "©",
  reg: "®",
  trade: "™",
  frac12: "1/2",
  frac14: "1/4",
  frac34: "3/4",
  eacute: "é",
  egrave: "è",
  ecirc: "ê",
  aacute: "á",
  agrave: "à",
  acirc: "â",
  auml: "ä",
  iacute: "í",
  oacute: "ó",
  ouml: "ö",
  uacute: "ú",
  uuml: "ü",
  ntilde: "ñ",
  ccedil: "ç",
};

export function decodeEntities(input: string): string {
  if (!input.includes("&")) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z0-9]+);/g, (full, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    if (body.startsWith("#")) {
      const code = parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    const hit = ENTITIES[body] ?? ENTITIES[body.toLowerCase()];
    return hit !== undefined ? hit : full;
  });
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=/>"'`]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of raw.matchAll(re)) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[key] = decodeEntities(val);
  }
  return attrs;
}

function shouldAutoClose(openTag: string, nextTag: string): boolean {
  if (openTag === "p" && BLOCK_CLOSES_P.has(nextTag)) return true;
  if (openTag === "li" && nextTag === "li") return true;
  if ((openTag === "td" || openTag === "th") && (nextTag === "td" || nextTag === "th" || nextTag === "tr")) return true;
  if (openTag === "tr" && (nextTag === "tr" || nextTag === "tbody" || nextTag === "thead" || nextTag === "tfoot"))
    return true;
  if (
    (openTag === "thead" || openTag === "tbody" || openTag === "tfoot") &&
    (nextTag === "thead" || nextTag === "tbody" || nextTag === "tfoot")
  )
    return true;
  return false;
}

export function parseHtml(html: string): HtmlElement {
  const root: HtmlElement = { kind: "element", tag: "root", attrs: {}, children: [] };
  const stack: HtmlElement[] = [root];
  let pos = 0;
  const len = html.length;

  const appendText = (raw: string) => {
    if (!raw) return;
    const decoded = decodeEntities(raw.replace(/\u00a0/g, " "));
    if (!decoded) return;
    const top = stack[stack.length - 1];
    const last = top.children[top.children.length - 1];
    if (last?.kind === "text") last.text += decoded;
    else top.children.push({ kind: "text", text: decoded });
  };

  while (pos < len) {
    const lt = html.indexOf("<", pos);
    if (lt < 0) {
      appendText(html.slice(pos));
      break;
    }
    if (lt > pos) appendText(html.slice(pos, lt));

    // HTML comments
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      pos = end < 0 ? len : end + 3;
      continue;
    }
    // Doctype / declarations / CDATA
    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      const end = html.indexOf(">", lt + 2);
      pos = end < 0 ? len : end + 1;
      continue;
    }

    const gt = findTagEnd(html, lt + 1);
    if (gt < 0) {
      appendText(html.slice(lt));
      break;
    }

    const inside = html.slice(lt + 1, gt).trim();
    pos = gt + 1;
    if (!inside) continue;

    // Closing tag
    if (inside.startsWith("/")) {
      const closeTag = inside
        .slice(1)
        .trim()
        .split(/[\s/>]/)[0]
        .toLowerCase();
      if (!closeTag) continue;
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closeTag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const selfClosing = inside.endsWith("/");
    const clean = selfClosing ? inside.slice(0, -1).trim() : inside;
    const spaceIdx = clean.search(/\s/);
    const tag = (spaceIdx < 0 ? clean : clean.slice(0, spaceIdx)).toLowerCase();
    if (!/^[a-z][a-z0-9-]*$/.test(tag)) {
      appendText(`<${inside}>`);
      continue;
    }
    const attrStr = spaceIdx < 0 ? "" : clean.slice(spaceIdx + 1);

    while (stack.length > 1 && shouldAutoClose(stack[stack.length - 1].tag, tag)) {
      stack.pop();
    }

    const el: HtmlElement = {
      kind: "element",
      tag,
      attrs: attrStr ? parseAttrs(attrStr) : {},
      children: [],
    };
    stack[stack.length - 1].children.push(el);

    if (selfClosing || VOID_TAGS.has(tag)) continue;

    if (RAW_TEXT_TAGS.has(tag)) {
      const closeRe = new RegExp(`</${tag}\\s*>`, "ig");
      closeRe.lastIndex = pos;
      const m = closeRe.exec(html);
      if (m) {
        const rawText = html.slice(pos, m.index);
        if (rawText) el.children.push({ kind: "text", text: tag === "title" ? decodeEntities(rawText) : rawText });
        pos = m.index + m[0].length;
      } else {
        pos = len;
      }
      continue;
    }

    stack.push(el);
  }

  return root;
}

function findTagEnd(html: string, start: number): number {
  let quote = "";
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

export function classList(el: HtmlElement): string[] {
  const raw = el.attrs.class;
  return raw ? raw.trim().split(/\s+/).filter(Boolean) : [];
}

export function hasClass(el: HtmlElement, name: string): boolean {
  return classList(el).includes(name);
}

export function hasClassMatching(el: HtmlElement, re: RegExp): boolean {
  return classList(el).some((c) => re.test(c));
}

export function textOf(node: HtmlNode): string {
  if (node.kind === "text") return node.text;
  if (node.attrs["aria-hidden"] === "true") return "";
  if (node.tag === "br") return "\n";
  let out = "";
  for (const child of node.children) out += textOf(child);
  return out;
}

export function findFirst(root: HtmlElement, pred: (el: HtmlElement) => boolean): HtmlElement | null {
  for (const child of root.children) {
    if (child.kind !== "element") continue;
    if (pred(child)) return child;
    const hit = findFirst(child, pred);
    if (hit) return hit;
  }
  return null;
}

export function findAll(root: HtmlElement, pred: (el: HtmlElement) => boolean, out: HtmlElement[] = []): HtmlElement[] {
  for (const child of root.children) {
    if (child.kind !== "element") continue;
    if (pred(child)) out.push(child);
    findAll(child, pred, out);
  }
  return out;
}
