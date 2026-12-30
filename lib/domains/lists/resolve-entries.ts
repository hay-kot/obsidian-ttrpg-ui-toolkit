/**
 * Resolve a `rpg list.*` block's entries into rendered markdown lines.
 *
 * Each entry's `call` (`@[[/folder/]].fn()` / `@[[file]].fn(id)`) is parsed
 * with the shared {@link parseCall} grammar, then resolved into a set of
 * field-records. The entry's `format` template is applied once per record.
 *
 * Field source — the entry call's terminal selects which block feeds `${…}`:
 *   - `.block(0)` / `.block(2)` → the Nth `rpg` fence's head (by doc order).
 *   - `.block(id)`              → the fence whose id / name / kind matches.
 *   - `.block()` / `.file()`    → the file's own top-level frontmatter.
 *   - `.fn()` (legacy)          → first fence of kind `fn` (e.g. `.spell()`).
 *   `name` falls back to the file basename; `basename`/`path` are injected.
 *
 * Special terminal `fn`:
 *   - `.list(id)` composes another `rpg list` block: its entries are resolved
 *     to records and re-formatted by THIS entry's `format`. A visited-set
 *     guards against cycles.
 *
 * IO is abstracted behind {@link ListSource} so the resolver is unit-testable
 * without Obsidian; `appListSource` (in the render child) is the production
 * adapter.
 */

import { parse as parseYAML } from "yaml";
import { attachFileNamespaces, mergeFileData, pickStringSource } from "lib/domains/references/file-data";
import { evaluateFilter, parseFilterExpr } from "lib/domains/references/filter-expr";
import { parseCall, type ChainSegment, type ParsedCall } from "lib/domains/references/parse-call";
import { mapMonster } from "lib/domains/statblocks/monster-fields";
import { monsterVariantsOfYaml } from "lib/domains/statblocks/variable-cr";
import { formatLine } from "./format-line";
import { isHomebrewSource } from "./official-sources";
import { parseListBlock } from "./parse-list-block";
import type { ListBlock, ListHighlight, ListLine, ResolvedRecord } from "./types";

/** A vault file reference (path + extension-less basename). */
export interface ListFile {
  path: string;
  basename: string;
}

/** IO surface the resolver needs — injected for testability. */
export interface ListSource {
  /** `.md` files directly inside a folder target (e.g. `"spells/cantrips/"`),
   *  sorted by basename. */
  listFolderFiles(folderTarget: string): ListFile[];
  /** Resolve a wikilink/path target (relative to `sourcePath`) to a file. */
  resolveFile(target: string, sourcePath: string): ListFile | null;
  /** Read a file's full text, or null when unreadable. */
  read(path: string): Promise<string | null>;
  /** A file's top-level YAML frontmatter (fallback field source). */
  frontmatter(path: string): Record<string, unknown> | undefined;
  /** Optional cached fence scanner — avoids re-reading and re-parsing YAML
   *  across multiple list/table blocks targeting the same folder. */
  fences?(path: string): Promise<FenceInfo[] | null>;
}

/** Parse a fence body's YAML head: the lines before the first standalone
 *  `---`, or the whole body in pure-YAML fences. */
function parseFenceHead(rawBody: string): Record<string, unknown> {
  const headLines: string[] = [];
  for (const line of rawBody.split("\n")) {
    if (line.trim() === "---") break;
    headLines.push(line);
  }
  const head = headLines.join("\n");
  if (!head.trim()) return {};
  try {
    const parsed = parseYAML(head);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export interface FenceInfo {
  entity: string;
  block?: string;
  head: Record<string, unknown>;
}

/** Every `rpg <entity>[.<block>]` fence in document order, with parsed heads.
 *  Matches both dotted (`rpg item.magic`) and dotless (`rpg spell`) fences. */
export function findAllFences(content: string): FenceInfo[] {
  if (!content) return [];
  const out: FenceInfo[] = [];
  const openRe = /^(`{3,})\s*rpg\s+([A-Za-z_][\w-]*)(?:\.([A-Za-z_][\w-]*))?\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(content)) !== null) {
    const ticks = m[1].length;
    const bodyStart = m.index + m[0].length + 1;
    const closeRe = new RegExp("^`{" + ticks + ",}\\s*$", "m");
    const rest = content.slice(bodyStart);
    const cm = closeRe.exec(rest);
    const rawBody = cm ? rest.slice(0, cm.index) : rest;
    out.push({ entity: m[2], block: m[3], head: parseFenceHead(rawBody) });
    openRe.lastIndex = bodyStart + (cm ? cm.index + cm[0].length : rest.length);
  }
  return out;
}

function fenceMatches(f: FenceInfo, want: string): boolean {
  const id = typeof f.head.id === "string" ? f.head.id : undefined;
  const nm = typeof f.head.name === "string" ? f.head.name : undefined;
  return (
    id === want ||
    nm === want ||
    f.entity === want ||
    f.block === want ||
    (f.block !== undefined && `${f.entity}.${f.block}` === want)
  );
}

/** First fence matching a kind (`entity`, `block`, `entity.block`, id, or name). */
export function findFenceBody(content: string, kind: string): Record<string, unknown> | null {
  if (!content || !kind) return null;
  for (const f of findAllFences(content)) if (fenceMatches(f, kind)) return f.head;
  return null;
}

function selectFenceFieldsFromList(fences: FenceInfo[], call: ParsedCall): Record<string, unknown> | null {
  if (call.fn === "file") return null;
  if (call.fn === "block") {
    const spec = call.args[0];
    if (spec === undefined || spec === null || spec === "") return null; // .block() → file fm
    if (typeof spec === "number") return fences[spec]?.head ?? null;
    const want = String(spec);
    for (const f of fences) if (fenceMatches(f, want)) return f.head;
    return null;
  }
  // Legacy: a terminal fn (e.g. `.spell()`) names a block kind.
  for (const f of fences) if (fenceMatches(f, call.fn)) return f.head;
  return null;
}

/**
 * Decide which fields a record draws from, per the entry call's terminal:
 *   - `.block()` / `.file()`    → null (caller falls back to file frontmatter)
 *   - `.block(0)` / `.block(2)` → that fence's head, by document index
 *   - `.block(id)`              → fence whose id / name / kind matches
 *   - `.fn()` (legacy)          → first fence of kind `fn`
 * Returns null to mean "use the file's own frontmatter".
 */
function selectFenceFields(content: string, call: ParsedCall): Record<string, unknown> | null {
  if (call.fn === "file") return null;
  if (call.fn === "block") {
    const spec = call.args[0];
    if (spec === undefined || spec === null || spec === "") return null;
  }
  return selectFenceFieldsFromList(findAllFences(content), call);
}

interface HarvestedFileFields {
  fields: Record<string, unknown>;
  blockFm: Record<string, unknown> | null;
}

async function harvestFileFields(file: ListFile, call: ParsedCall, source: ListSource): Promise<HarvestedFileFields> {
  const fileFm = source.frontmatter(file.path);
  if (
    call.fn === "file" ||
    (call.fn === "block" && (call.args[0] === undefined || call.args[0] === null || call.args[0] === ""))
  ) {
    return {
      fields: mergeFileData(fileFm, null, { basename: file.basename }),
      blockFm: null,
    };
  }
  let picked: Record<string, unknown> | null = null;
  if (source.fences) {
    const fences = await source.fences(file.path);
    picked = fences ? selectFenceFieldsFromList(fences, call) : null;
  } else {
    const content = await source.read(file.path);
    picked = content ? selectFenceFields(content, call) : null;
  }
  if (!picked) {
    return {
      fields: mergeFileData(fileFm, null, { basename: file.basename }),
      blockFm: null,
    };
  }
  return {
    fields: mergeFileData(fileFm, picked, { preferBlockSource: true }),
    blockFm: picked,
  };
}

/** Evaluate any `.filter(expr)` chain segments against a record's fields. */
function passesFilters(chain: ChainSegment[], data: Record<string, unknown>): boolean {
  for (const seg of chain) {
    if (seg.fn !== "filter") continue;
    const exprStr = seg.args.map(String).join(", ");
    const expr = parseFilterExpr(exprStr);
    if (!expr || !evaluateFilter(expr, data)) return false;
  }
  return true;
}

function formatAppliesToKind(appliesTo: unknown): string | undefined {
  if (!appliesTo || typeof appliesTo !== "object") return undefined;
  const kinds = (appliesTo as { kinds?: unknown }).kinds;
  if (!Array.isArray(kinds) || kinds.length === 0) return undefined;
  return kinds
    .map((k) => String(k))
    .map((k) => (k === "wondrous" ? "Wondrous Item" : k.charAt(0).toUpperCase() + k.slice(1)))
    .join(" / ");
}

function formatTierLabel(tier: unknown): string {
  if (tier == null || String(tier).trim() === "") return "—";
  const s = String(tier).trim();
  return /^tier\b/i.test(s) ? s : `Tier ${s}`;
}

function extractVariantEntries(fields: Record<string, unknown>): Array<Record<string, unknown>> | null {
  if (Array.isArray(fields.rarities) && fields.rarities.length > 0) {
    return fields.rarities.filter((r): r is Record<string, unknown> => !!r && typeof r === "object");
  }
  const rarityStr = typeof fields.rarity === "string" ? fields.rarity.trim() : "";
  if (!/varies/i.test(rarityStr) || !fields.variants) return null;
  if (Array.isArray(fields.variants)) {
    return fields.variants.filter((r): r is Record<string, unknown> => !!r && typeof r === "object");
  }
  if (typeof fields.variants === "object") {
    const obj = fields.variants as Record<string, unknown>;
    if (Array.isArray(obj.rows)) {
      return obj.rows.filter((r): r is Record<string, unknown> => !!r && typeof r === "object");
    }
    return Object.entries(obj)
      .filter(([, v]) => !!v && typeof v === "object")
      .map(([k, v]) => ({ variant: k, ...(v as Record<string, unknown>) }));
  }
  return null;
}

function variantSuffix(v: Record<string, unknown>): string | undefined {
  if (typeof v.variant === "string" && v.variant.trim()) return v.variant.trim();
  if (typeof v.type_of_giant === "string" && v.type_of_giant.trim()) return v.type_of_giant.trim();
  if (typeof v.potion_of === "string" && v.potion_of.trim()) {
    const p = v.potion_of.trim();
    return /^healing$/i.test(p) ? undefined : p.replace(/\s+healing$/i, "");
  }
  if (v.spell_circle != null && String(v.spell_circle).trim()) {
    const sc = String(v.spell_circle).trim();
    return /cantrip/i.test(sc) ? "cantrip" : `${sc}-circle spell`;
  }
  if (typeof v.bonus === "string" && v.bonus.trim()) return v.bonus.trim();
  return undefined;
}

/** Build one or more candidate records from a file's harvested fields, expanding
 *  per-rarity entries (`rarities:` or `variants:` on `Rarity Varies` items) so
 *  each rarity variant can match `.filter(rarity == ...)` independently. */
function buildRecords(
  fields: Record<string, unknown>,
  file: ListFile,
  homebrew: boolean,
  fileFm?: Record<string, unknown>,
  blockFm?: Record<string, unknown> | null
): ResolvedRecord[] {
  const baseName = typeof fields.name === "string" && fields.name ? fields.name : file.basename;
  const baseLink = file.basename === baseName ? `[[${file.basename}]]` : `[[${file.basename}|${baseName}]]`;
  const resolvedType =
    (typeof fields.type === "string" && fields.type.trim()) || formatAppliesToKind(fields.applies_to);
  const variantRows = extractVariantEntries(fields);

  if (variantRows && variantRows.length > 0) {
    return variantRows.map((v) => {
      const suffix = variantSuffix(v);
      const label = suffix ? `${baseName} (${suffix})` : baseName;
      const link = suffix ? `${baseLink} (${suffix})` : baseLink;
      const tier = v.tier ?? fields.tier;
      const cost = v.cost ?? v.price ?? fields.cost ?? fields.price ?? "—";
      const rarity = v.rarity ?? fields.rarity;
      const themes = v.themes ?? fields.themes;
      return {
        fields: attachFileNamespaces(
          {
            ...fields,
            ...v,
            ...(resolvedType ? { type: resolvedType } : {}),
            rarity,
            tier,
            tier_label: formatTierLabel(tier),
            themes,
            cost,
            variant: suffix ?? "",
            name: baseName,
            label,
            link,
            basename: file.basename,
            path: file.path,
            homebrew,
          },
          fileFm,
          blockFm
        ),
        name: label,
        file: file.path,
      };
    });
  }

  const tier = fields.tier;
  const cost = fields.cost ?? fields.price ?? "—";
  return [
    {
      fields: attachFileNamespaces(
        {
          ...fields,
          ...(resolvedType ? { type: resolvedType } : {}),
          cost,
          tier_label: formatTierLabel(tier),
          name: baseName,
          label: baseName,
          link: baseLink,
          basename: file.basename,
          path: file.path,
          homebrew,
        },
        fileFm,
        blockFm
      ),
      name: baseName,
      file: file.path,
    },
  ];
}

/** Parse a CR-like token for ordering (`"1/8"` → 0.125); NaN when non-numeric. */
function parseNumericish(s: string): number {
  const t = s.trim();
  const frac = t.match(/^(-?\d+)\s*\/\s*(\d+)$/);
  if (frac) {
    const d = Number(frac[2]);
    return d !== 0 ? Number(frac[1]) / d : NaN;
  }
  const n = Number(t);
  return t !== "" && Number.isFinite(n) ? n : NaN;
}

/** Ascending compare: numeric (incl. fraction) keys sort numerically and ahead
 *  of any non-numeric keys (which sort alphabetically). */
function compareGroupKeys(a: string, b: string): number {
  const na = parseNumericish(a);
  const nb = parseNumericish(b);
  const aNum = !Number.isNaN(na);
  const bNum = !Number.isNaN(nb);
  if (aNum && bNum) return na - nb;
  if (aNum) return -1;
  if (bNum) return 1;
  return a.localeCompare(b);
}

function fieldToString(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return String(v).trim();
}

/** A `"Head, Tail"` name reads as two items in a comma-joined list, so render
 *  `"Lizard, Giant"` as `"Lizard (Giant)"`. Names without `", "` pass through. */
function adaptGroupName(name: string): string {
  const idx = name.indexOf(", ");
  return idx >= 0 ? `${name.slice(0, idx)} (${name.slice(idx + 2)})` : name;
}

/**
 * Collapse records into one synthetic record per distinct value of `field`,
 * ordered ascending (CR-aware). Each group record exposes:
 *   - `[field]`  the group key (e.g. `cr`)
 *   - `links`    members as `[[name]]` wikilinks, comma-joined (name-sorted)
 *   - `names`    members' plain names, comma-joined
 *   - `count`    member count
 * so a `format` like `["${links}", "${cr}"]` prints "links… | CR".
 */
function groupRecords(records: ResolvedRecord[], field: string): ResolvedRecord[] {
  const groups = new Map<string, ResolvedRecord[]>();
  for (const r of records) {
    const key = fieldToString(r.fields[field]);
    if (!key) continue; // ignore records that don't have the grouped attribute
    let arr = groups.get(key);
    if (!arr) groups.set(key, (arr = []));
    arr.push(r);
  }
  return [...groups.keys()].sort(compareGroupKeys).map((key) => {
    const members = groups
      .get(key)!
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
    // `"Lizard, Giant"` → display `"Lizard (Giant)"`, linking the real target:
    // `[[Lizard, Giant|Lizard (Giant)]]`. Comma-free names use a bare `[[name]]`.
    const linkOf = (m: ResolvedRecord) => {
      const disp = adaptGroupName(m.name);
      return disp === m.name ? `[[${m.name}]]` : `[[${m.name}|${disp}]]`;
    };
    return {
      fields: {
        [field]: key,
        links: members.map(linkOf).join(", "),
        names: members.map((m) => adaptGroupName(m.name)).join(", "),
        count: members.length,
        homebrew: members.some((m) => m.fields.homebrew === true),
      },
      name: key,
      file: members[0]?.file ?? "",
    };
  });
}

/** Locate a `rpg list.*` fence by id (or the first one) in a file's content. */
function findListFence(content: string, id: string | undefined): ListBlock | null {
  const openRe = /^(`{3,})\s*rpg\s+list(?:\.([A-Za-z0-9_-]+))?\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(content)) !== null) {
    const ticks = m[1].length;
    const blockName = m[2] ?? "";
    const bodyStart = m.index + m[0].length + 1;
    const closeRe = new RegExp("^`{" + ticks + ",}\\s*$", "m");
    const rest = content.slice(bodyStart);
    const cm = closeRe.exec(rest);
    const body = cm ? rest.slice(0, cm.index) : rest;
    const block = parseListBlock(blockName, body);
    if (!id || block.id === id) return block;
    openRe.lastIndex = bodyStart + (cm ? cm.index + cm[0].length : rest.length);
  }
  return null;
}

/**
 * A `stat.monster` carrying `category: "[[Cat]]"` inherits its effective
 * `habitat` / `treasure` from that category for data purposes (filtering,
 * grouping, `${habitat}`), so categorized creatures answer to their category's
 * terrain. The monster card still hides its own habitat line when categorized;
 * this only affects fetched field values. The monster's own value wins; the
 * category only fills it in when the monster has none.
 */
async function applyCategoryInheritance(
  fields: Record<string, unknown>,
  source: ListSource,
  sourcePath: string,
  cache?: Map<string, Record<string, unknown> | null>
): Promise<Record<string, unknown>> {
  const cat = typeof fields.category === "string" ? fields.category.trim() : "";
  if (!cat) return fields;
  const target = cat
    .replace(/^\[\[|\]\]$/g, "")
    .split("|")[0]
    .split("#")[0]
    .trim();
  if (!target) return fields;
  let head = cache?.get(target);
  if (head === undefined) {
    head = null;
    const file = source.resolveFile(target, sourcePath);
    if (file) {
      const content = await source.read(file.path);
      if (content) head = findFenceBody(content, "stat.category") ?? findFenceBody(content, "stat.group");
    }
    cache?.set(target, head);
  }
  if (!head) return fields;
  const out = { ...fields };
  // The monster's own value wins; the category only fills a gap (no own value).
  if (!fieldToString(out.habitat) && head.habitat != null) out.habitat = head.habitat;
  if (!fieldToString(out.treasure) && head.treasure != null) out.treasure = head.treasure;
  return out;
}

/**
 * Resolve a single parsed call into field-records. Threads a `visited` set
 * (keyed by `path#id`) to guard `.list(id)` composition cycles.
 */
export async function resolveRecords(
  call: ParsedCall,
  sourcePath: string,
  source: ListSource,
  visited: Set<string>,
  officialSources: string[]
): Promise<ResolvedRecord[]> {
  // `.list(id)` composition — import another list block's records.
  if (call.fn === "list") {
    const file = source.resolveFile(call.target, sourcePath);
    if (!file) return [];
    const id = typeof call.args[0] === "string" ? (call.args[0] as string) : undefined;
    const key = `${file.path}#${id ?? "*"}`;
    if (visited.has(key)) return [];
    visited.add(key);
    const content = await source.read(file.path);
    if (!content) return [];
    const block = findListFence(content, id);
    if (!block) return [];
    const out: ResolvedRecord[] = [];
    for (const entry of block.entries) {
      // Composition imports field-records; literal `text` lines have none.
      if (!entry.call) continue;
      const inner = parseCall(entry.call);
      if (!inner) continue;
      out.push(...(await resolveRecords(inner, file.path, source, visited, officialSources)));
    }
    return out;
  }

  // Folder target — one or more records per `.md` file, resolved in parallel.
  if (call.target.endsWith("/")) {
    const catCache = new Map<string, Record<string, unknown> | null>();
    const files = source.listFolderFiles(call.target);
    const perFile = await Promise.all(
      files.map(async (file) => {
        const fileFm = source.frontmatter(file.path);
        const harvested = await harvestFileFields(file, call, source);
        const expanded = await expandFileRecords(harvested, file, fileFm, source, officialSources, catCache);
        return expanded.filter((r) => passesFilters(call.chain, r.fields));
      })
    );
    const flat = perFile.flat();
    if (flat.some((r) => typeof r.fields._monsterVariantSort === "string")) {
      flat.sort((a, b) =>
        String(a.fields._monsterVariantSort ?? a.fields.basename ?? a.name).localeCompare(
          String(b.fields._monsterVariantSort ?? b.fields.basename ?? b.name)
        )
      );
    }
    return flat;
  }

  // Single-file target — one or more records.
  const file = source.resolveFile(call.target, sourcePath);
  if (!file) return [];
  const fileFm = source.frontmatter(file.path);
  const harvested = await harvestFileFields(file, call, source);
  const expanded = await expandFileRecords(harvested, file, fileFm, source, officialSources);
  return expanded.filter((r) => passesFilters(call.chain, r.fields));
}

async function expandFileRecords(
  harvested: HarvestedFileFields,
  file: ListFile,
  fileFm: Record<string, unknown> | undefined,
  source: ListSource,
  officialSources: string[],
  catCache?: Map<string, Record<string, unknown> | null>
): Promise<ResolvedRecord[]> {
  const { fields: raw, blockFm } = harvested;
  const hasMonsterVariants =
    Boolean(raw.ranks && typeof raw.ranks === "object" && !Array.isArray(raw.ranks)) ||
    Boolean(raw.themes && typeof raw.themes === "object" && !Array.isArray(raw.themes));
  if (hasMonsterVariants) {
    const baseName = typeof raw.name === "string" && raw.name ? raw.name : file.basename;
    const variants = monsterVariantsOfYaml(raw, baseName);
    if (variants.length > 0) {
      const out: ResolvedRecord[] = [];
      for (const v of variants) {
        const mapped = mapMonster({
          ...raw,
          ...(v.theme ? { _theme: v.theme } : {}),
          _cr: v.cr,
        });
        const variantSource = pickStringSource(mapped.source, raw.source, fileFm?.source);
        const homebrew = isHomebrewSource(variantSource, officialSources);
        const variantRaw: Record<string, unknown> = {
          ...raw,
          name: v.name,
          type: mapped.type || raw.type,
          cr: v.cr,
          role: mapped.role ?? "",
          subrole: mapped.subrole ?? "",
          habitat: mapped.habitat ?? "",
          treasure: mapped.treasure ?? "",
          category: mapped.category ?? "",
          ...(variantSource !== undefined ? { source: variantSource } : {}),
          ...(v.theme ? { theme: v.theme } : {}),
          _monsterVariantSort: v.name,
        };
        const inherited = await applyCategoryInheritance(variantRaw, source, file.path, catCache);
        const link = file.basename === v.name ? `[[${file.basename}]]` : `[[${file.basename}|${v.name}]]`;
        const cost = inherited.cost ?? inherited.price ?? "—";
        out.push({
          fields: attachFileNamespaces(
            {
              ...inherited,
              cost,
              tier_label: formatTierLabel(inherited.tier),
              name: v.name,
              label: v.name,
              link,
              basename: file.basename,
              path: file.path,
              homebrew,
            },
            fileFm,
            blockFm
          ),
          name: v.name,
          file: file.path,
        });
      }
      return out;
    }
  }
  const homebrew = isHomebrewSource(pickStringSource(raw.source, fileFm?.source), officialSources);
  const fields = await applyCategoryInheritance(raw, source, file.path, catCache);
  return buildRecords(fields, file, homebrew, fileFm, blockFm);
}

/**
 * Resolve every entry of a list block into rendered markdown lines, in
 * authored order. Seeds the visited-set with this block so a list cannot
 * import itself.
 */
export async function resolveListLines(
  block: ListBlock,
  sourcePath: string,
  source: ListSource,
  officialSources: string[] = []
): Promise<ListLine[]> {
  const visited = new Set<string>([`${sourcePath}#${block.id}`]);
  const lines: ListLine[] = [];
  for (const entry of block.entries) {
    // Literal line: fixed markdown, used as-is (mixes with call entries).
    if (typeof entry.text === "string") {
      lines.push({ listId: block.id, markdown: entry.text, file: "" });
      continue;
    }
    // Explicit multi-cell row (`- [A, B]`): one row, each item a cell.
    if (entry.items && entry.items.length > 0) {
      lines.push({ listId: block.id, markdown: "", cells: entry.items, file: "" });
      continue;
    }
    if (!entry.call) continue;
    const call = parseCall(entry.call);
    if (!call) continue;
    // `.highlight(when?, label:, color:)` anywhere in the chain badges lines.
    // Default (no `when`): highlight homebrew records (the `homebrew` field,
    // from the file's `source:` vs the system's official sources). A `when`
    // condition (positional or named filter expression) overrides — e.g.
    // `.highlight(when: 'name like /[ºᴷᴰᴴ]/')` to flag by filename marker.
    const hl = call.chain.find((s) => s.fn === "highlight");
    let highlightFor: ((fields: Record<string, unknown>) => ListHighlight | undefined) | null = null;
    if (hl) {
      const label = typeof hl.params.label === "string" ? hl.params.label : undefined;
      const color = typeof hl.params.color === "string" ? hl.params.color : undefined;
      const whenRaw =
        typeof hl.params.when === "string" ? hl.params.when : typeof hl.args[0] === "string" ? hl.args[0] : undefined;
      const cond = whenRaw ? parseFilterExpr(whenRaw) : null;
      highlightFor = (fields) => {
        const match = cond ? evaluateFilter(cond, fields) : fields.homebrew === true;
        return match ? { label, color } : undefined;
      };
    }
    const records = await resolveRecords(call, sourcePath, source, visited, officialSources);
    // `.group(field)` collapses the records into one row per distinct field
    // value (e.g. one row per CR), exposing `${links}` / `${names}` / `${count}`.
    const groupSeg = call.chain.find((s) => s.fn === "group");
    const groupField = groupSeg && typeof groupSeg.args[0] === "string" ? (groupSeg.args[0] as string) : undefined;
    const finalRecords = groupField ? groupRecords(records, groupField) : records;
    for (const record of finalRecords) {
      const cells = entry.formatCells ? entry.formatCells.map((t) => formatLine(t, record.fields)) : undefined;
      lines.push({
        listId: block.id,
        markdown: cells ? "" : formatLine(entry.format ?? "${name}", record.fields),
        cells,
        file: record.file,
        highlight: highlightFor ? highlightFor(record.fields) : undefined,
      });
    }
  }
  return lines;
}
