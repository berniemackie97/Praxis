// Rewrites upstream's product name in text people or agents read. Upstream merges bring new T3
// text each time; `node scripts/rebrand.ts` applies the same rules again instead of hand edits.
import { PRAXIS_BRAND } from "@t3tools/shared/brand";
import { parseSync, Visitor } from "vite-plus";

import { replaceUpstreamMark } from "./praxis-mark.ts";

/** Names that stay: other products, credit to upstream, and words of its own wire formats. */
const KEPT =
  /T3 (?:Chat|Pierre|Tools|release)\b|\bT3-[A-Z]|\bT3-code\.|Namespace T3\b|(?:upstream|on the) T3 Code\b/;

/** npm's `t3` is upstream's package, so the advice to run it becomes a link to our releases. */
const UPSTREAM_NPM_CLI = /\\?`npx t3@latest\\?`/g;

export function rebrandText(text: string): string {
  return (
    text
      .replace(UPSTREAM_NPM_CLI, PRAXIS_BRAND.urls.releases)
      .replace(/\bT3(?:%20|\+)Code\b/g, "Praxis")
      .replace(/\bT3-Code\b/g, "Praxis")
      .replace(/(?<!\bupstream |\bbased on the )\bT3[ \u00a0]Code\b/gu, "Praxis")
      .replace(/\bT3[ \u00a0]CONNECT\b/gu, "PRAXIS CONNECT")
      // Source text: in "\\nT3 threads" the name follows an escape. `T3.workflow` and `= T3;` are code.
      .replace(
        /(?:\b|(?<=\\[nrt]))T3\b(?!-[A-Z]|\.[A-Za-z]|;)/gu,
        (match, offset: number, whole: string) => {
          const around = whole.slice(Math.max(0, offset - 10), offset + 12);
          return KEPT.test(around) ? match : "Praxis";
        },
      )
  );
}

/** German and Swedish join the name to a noun ("T3-Thread"), which in code is a header name. */
export function rebrandTranslation(text: string): string {
  return rebrandText(text).replace(/\bT3-(?!Chat\b)/g, "Praxis-");
}

/**
 * Files that name upstream on purpose. Every entry needs its reason: a file listed here is never
 * rewritten and never reported.
 */
export const REBRAND_EXCLUDED: ReadonlyArray<{ readonly path: RegExp; readonly why: string }> = [
  { path: /^apps\/(marketing|docs)\//, why: "upstream's own sites, not built or shipped here" },
  { path: /^packages\/shared\/src\/brand/, why: "defines and tests the forbidden names" },
  { path: /^scripts\/(lib\/)?(rebrand|praxis-mark)/, why: "holds these rules" },
  { path: /praxisIsolation|praxis-dev-isolation/, why: "blocks upstream's services by name" },
  {
    path: /^apps\/desktop\/src\/app\/Desktop(UserData|LegacyLocalStorage)(\.test)?\.ts$/,
    why: "names profile folders that already exist on disk",
  },
  { path: /(^|\/)(node_modules|deps|Vendor)\//, why: "third-party code" },
  // Recorded provider sessions (.ndjson) are renamed: replays compare them with what we send now.
  { path: /\/fixtures\/.*(?<!\.ndjson)$/, why: "recorded data that no replay compares" },
  {
    path: /t3McpToolPresentation\.test\.ts$/,
    why: "matches the MCP server ID t3-code as providers capitalize it",
  },
  { path: /paletteSearch\.test\.ts$/, why: "searches thread titles a user wrote" },
  {
    path: /speech\/(customWords|SpeechService)\.test\.ts$/,
    why: "corrects dictation, so the name must match how it is spoken",
  },
  { path: /\.podspec$/, why: "credits upstream as the author of its modules" },
];

export const isRebrandExcluded = (path: string) =>
  REBRAND_EXCLUDED.some((entry) => entry.path.test(path));

const SCRIPT = /\.(tsx?|mts|[cm]?jsx?)$/;
/** Markup and native sources, where a whole-line comment is the only text left alone. */
const OTHER =
  /\.(swift|kt|xml|plist|svg|nsh|html|sh|ps1|desktop|webmanifest|ndjson|template)$|\/(metadata|package)\.json$/;
const COMMENT_LINE = /^\s*(\/\/|\*|\/\*|<!--|;|#(?!!))/;

export const isRebrandSource = (path: string) =>
  !isRebrandExcluded(path) && (SCRIPT.test(path) || OTHER.test(path));

interface Span {
  readonly start: number;
  readonly end: number;
}

/** Strings, templates, JSX text and patterns that match them; never comments or identifiers. */
function readableSpans(path: string, source: string): ReadonlyArray<Span> {
  const { program } = parseSync(path, source);
  const spans: Array<Span> = [];
  const add = ({ start, end }: Span) => void spans.push({ start, end });
  new Visitor({
    Literal: (node) => {
      if (typeof node.value === "string" || "regex" in node) add(node);
    },
    TemplateElement: add,
    JSXText: add,
  }).visit(program);
  return spans.sort((left, right) => left.start - right.start);
}

/** The file with its readable text and mark rebranded, or the same string when nothing changes. */
export function rebrandSource(path: string, original: string): string {
  const source = replaceUpstreamMark(original);
  if (!/T3\b|npx t3@latest/.test(source)) return source;
  if (!SCRIPT.test(path)) {
    return source
      .split("\n")
      .map((line) => (COMMENT_LINE.test(line) ? line : rebrandText(line)))
      .join("\n");
  }
  let result = "";
  let cursor = 0;
  for (const { start, end } of readableSpans(path, source)) {
    result += source.slice(cursor, start) + rebrandText(source.slice(start, end));
    cursor = end;
  }
  return result + source.slice(cursor);
}

type CatalogValue =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<CatalogValue>
  | { readonly [key: string]: CatalogValue };

const rebrandValue = (value: CatalogValue): CatalogValue => {
  if (typeof value === "string") return rebrandTranslation(value);
  if (Array.isArray(value)) return value.map(rebrandValue);
  // Numbers index a message's variables, so only text may change.
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [key, rebrandValue(inner)]),
  );
};

/** Comparable text: wrapping a line splits the same sentence into different pieces. */
const textKey = (value: CatalogValue): string =>
  JSON.stringify(value, (_key, inner: unknown) =>
    Array.isArray(inner)
      ? inner.reduce<Array<unknown>>((merged, part) => {
          const last = merged.at(-1);
          if (typeof part === "string" && typeof last === "string")
            merged[merged.length - 1] = last + part;
          else merged.push(part);
          return merged;
        }, [])
      : inner,
  );

export const rebrandCatalog = (catalog: Catalog): Catalog =>
  Object.fromEntries(Object.entries(catalog).map(([key, value]) => [key, rebrandValue(value)]));

export type Catalog = Readonly<Record<string, CatalogValue>>;

/**
 * Carries translations over to the new keys. A catalog key is the hash of its English text, so
 * rewording the source makes the generator seed a new key in English and drop the translated one.
 */
export function carryTranslations(input: {
  readonly oldEnglish: Catalog;
  readonly newEnglish: Catalog;
  readonly oldLocale: Catalog;
  readonly newLocale: Catalog;
}): Catalog {
  const byText = new Map<string, Array<CatalogValue>>();
  for (const [key, english] of Object.entries(input.oldEnglish)) {
    if (key in input.newEnglish) continue;
    const text = textKey(rebrandValue(english));
    const translated = input.oldLocale[key];
    if (translated !== undefined) byText.set(text, [...(byText.get(text) ?? []), translated]);
  }
  return Object.fromEntries(
    Object.entries(input.newLocale).map(([key, value]) => {
      if (key in input.oldEnglish) return [key, rebrandValue(value)];
      const candidates = byText.get(textKey(input.newEnglish[key]!));
      // The same English can hold two keys with different context; they keep their order.
      const translated =
        candidates !== undefined && candidates.length > 1 ? candidates.shift() : candidates?.[0];
      return [key, translated === undefined ? value : rebrandValue(translated)];
    }),
  );
}
