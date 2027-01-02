import { parseStrictJson } from '../util/strict-json.js';

export interface Heading {
  level: number;
  text: string;
  line: number;
}

export interface MarkdownLink {
  target: string;
  line: number;
}

export interface FieldEntry {
  label: string;
  value: string;
  continuation: string[];
}

export interface IdBlock {
  id: string;
  line: number;
  fields: Map<string, FieldEntry>;
  text: string;
}

export interface MarkdownTable {
  header: string[];
  rows: string[][];
  line: number;
}

export interface ChangelogEntry {
  heading: string;
  line: number;
  subheadings: string[];
}

const FENCE = /^\s*(```|~~~)/;
const ATX_HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;

/** Lines with a flag for fenced code blocks, which never contribute headings, links, tables or fields. */
function scanLines(text: string): { text: string; inFence: boolean }[] {
  let inFence = false;
  return text.split(/\r?\n/).map((line) => {
    if (FENCE.test(line)) {
      inFence = !inFence;
      return { text: line, inFence: true };
    }
    return { text: line, inFence };
  });
}

export function parseHeadings(text: string): Heading[] {
  const headings: Heading[] = [];
  scanLines(text).forEach((line, index) => {
    if (line.inFence) return;
    const match = ATX_HEADING.exec(line.text);
    if (match) headings.push({ level: match[1].length, text: match[2].trim(), line: index + 1 });
  });
  return headings;
}

/**
 * Normalization used for exact alias matching (ARC-001): strip a leading section number, lowercase,
 * fold Unicode dashes and quotes, replace "&" with "and", collapse whitespace, trim trailing punctuation.
 */
export function normalizeHeading(text: string): string {
  return text
    .replace(/^\d+(?:\.\d+)*\.?\s+/, '')
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/&/g, 'and')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.:;,!?]+$/, '')
    .trim();
}

const LINK = /!?\[(?:[^[\]]|\[[^\]]*\])*\]\((<[^>]+>|[^()\s]+)(?:\s+"[^"]*")?\)/g;

export function parseMarkdownLinks(text: string): MarkdownLink[] {
  const links: MarkdownLink[] = [];
  scanLines(text).forEach((line, index) => {
    if (line.inFence) return;
    for (const match of line.text.matchAll(LINK)) {
      const raw = match[1].startsWith('<') ? match[1].slice(1, -1) : match[1];
      links.push({ target: raw, line: index + 1 });
    }
  });
  return links;
}

/** Local file part of a link target, or null for external, anchor-only or empty targets. */
export function linkFilePath(target: string): string | null {
  const trimmed = target.trim();
  if (trimmed === '' || trimmed.startsWith('#') || /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) return null;
  const withoutFragment = trimmed.replace(/[#?].*$/, '');
  if (withoutFragment === '') return null;
  try {
    return decodeURIComponent(withoutFragment);
  } catch {
    return withoutFragment;
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Whole-token match: `ABC-1` does not match inside `ABC-12` or `XABC-1`. */
export function containsToken(text: string, token: string): boolean {
  return new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(token)}(?![A-Za-z0-9_])`).test(text);
}

const FIELD = /^[-*]\s+\*\*(.+?)\*\*\s*:?\s*(.*)$/;

function parseFields(lines: readonly string[]): Map<string, FieldEntry> {
  const fields = new Map<string, FieldEntry>();
  let current: FieldEntry | null = null;
  for (const line of lines) {
    const match = FIELD.exec(line);
    if (match && !/^\s/.test(line)) {
      const label = match[1].replace(/:\s*$/, '').trim();
      current = { label, value: match[2].trim(), continuation: [] };
      if (!fields.has(label)) fields.set(label, current);
    } else if (current && line.trim() !== '') {
      current.continuation.push(line.trim());
    }
  }
  return fields;
}

/** `### <PREFIX>-NNN` blocks, each running to the next heading of level 3 or higher. */
export function parseIdBlocks(text: string, prefix: 'DR' | 'TASK'): IdBlock[] {
  const lines = scanLines(text);
  const opener = new RegExp(`^###\\s+(${prefix}-\\d{3})(?![\\w-])`);
  const blocks: IdBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].inFence) continue;
    const match = opener.exec(lines[i].text);
    if (!match) continue;
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length; j++) {
      const heading = lines[j].inFence ? null : ATX_HEADING.exec(lines[j].text);
      if (heading && heading[1].length <= 3) break;
      if (!lines[j].inFence) body.push(lines[j].text);
    }
    blocks.push({ id: match[1], line: i + 1, fields: parseFields(body), text: [lines[i].text, ...body].join('\n') });
    i = j - 1;
  }
  return blocks;
}

export function fieldText(field: FieldEntry | undefined): string {
  return field ? [field.value, ...field.continuation].join('\n').trim() : '';
}

function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

export function parseTables(text: string): MarkdownTable[] {
  const lines = scanLines(text);
  const tables: MarkdownTable[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const header = lines[i];
    const separator = lines[i + 1];
    if (header.inFence || separator.inFence || !header.text.trim().startsWith('|')) continue;
    if (!/^\s*\|?\s*:?-{2,}/.test(separator.text)) continue;
    const rows: string[][] = [];
    let j = i + 2;
    for (; j < lines.length && !lines[j].inFence && lines[j].text.trim().startsWith('|'); j++) rows.push(splitRow(lines[j].text));
    tables.push({ header: splitRow(header.text), rows, line: i + 1 });
    i = j - 1;
  }
  return tables;
}

/** Changelog entries (`## [..]`) after the entry-region marker, with their direct `###` subheadings. */
export function parseChangelogEntries(text: string, marker: string): ChangelogEntry[] {
  const start = text.indexOf(marker);
  const offset = start === -1 ? 0 : text.slice(0, start).split(/\r?\n/).length - 1;
  const region = start === -1 ? text : text.slice(start);
  const entries: ChangelogEntry[] = [];
  let current: ChangelogEntry | null = null;
  for (const heading of parseHeadings(region)) {
    if (heading.level === 2) {
      current = /^\[[^\]]+\]/.test(heading.text) ? { heading: heading.text, line: heading.line + offset, subheadings: [] } : null;
      if (current) entries.push(current);
    } else if (heading.level === 3 && current) {
      current.subheadings.push(heading.text);
    } else if (heading.level === 1) {
      current = null;
    }
  }
  return entries;
}

export function backtickTokens(text: string): string[] {
  return [...text.matchAll(/`([^`\n]+)`/g)].map((match) => match[1].trim()).filter((token) => token !== '');
}

export interface DocumentationMapRow {
  requirementId: string;
  source: string;
  artifactCell: string;
  line: number;
}

/** Rows of every table whose header has "Requirement" and "Repository Artifact" columns, whatever the source text. */
export function parseDocumentationMapRows(text: string): DocumentationMapRow[] {
  const rows: DocumentationMapRow[] = [];
  for (const table of parseTables(text)) {
    const header = table.header.map((cell) => cell.toLowerCase());
    const requirement = header.indexOf('requirement');
    const source = header.indexOf('source');
    const artifact = header.indexOf('repository artifact');
    if (requirement === -1 || artifact === -1) continue;
    table.rows.forEach((row, index) => {
      if (row.length !== table.header.length) return;
      rows.push({ requirementId: row[requirement], source: source === -1 ? '' : row[source], artifactCell: row[artifact], line: table.line + 2 + index });
    });
  }
  return rows;
}

/** A plain (unlinked) artifact cell that names a single file path, e.g. `docs/requirements.md`. */
export function plainArtifactPath(cell: string): string | null {
  const stripped = cell.replace(/`/g, '').trim();
  return /^[^\s[\]()<>|]+\.[A-Za-z0-9]+$/.test(stripped) ? stripped : null;
}

export type MarkerParse =
  | { state: 'absent' }
  | { state: 'duplicate' }
  | { state: 'unparseable' }
  | { state: 'present'; value: unknown };

/** Locates `<!-- requirement:<source>:<id> {json} -->`, the format written by the analyze-requirement CLI. */
export function findRequirementMarker(text: string, source: string, id: string): MarkerParse {
  const prefix = `<!-- requirement:${source}:${id} `;
  const start = text.indexOf(prefix);
  if (start === -1) return { state: 'absent' };
  if (text.indexOf(prefix, start + prefix.length) !== -1) return { state: 'duplicate' };
  const end = text.indexOf('-->', start);
  if (end === -1) return { state: 'unparseable' };
  try {
    return { state: 'present', value: parseStrictJson(text.slice(start + prefix.length, end).trim(), 'requirement marker') };
  } catch {
    return { state: 'unparseable' };
  }
}

export interface RequirementRecord {
  source: string;
  sourceId: string;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  contentHash: string;
  version: unknown;
  updatedAt: unknown;
}

export interface RequirementInspection {
  /** null when the fields needed to hash and compare the requirement are invalid. */
  record: RequirementRecord | null;
  problems: string[];
}

const HASH = /^[0-9a-f]{64}$/;

/** Checks a normalized requirement. Version fields are reported as problems but do not invalidate the record. */
export function inspectRequirement(value: unknown, source: string, id: string): RequirementInspection {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { record: null, problems: ['not an object'] };
  const raw = value as Record<string, unknown>;
  const core: string[] = [];
  if (raw.source !== source) core.push('source');
  if (raw.sourceId !== id) core.push('sourceId');
  for (const key of ['title', 'description'] as const) if (typeof raw[key] !== 'string') core.push(key);
  if (!Array.isArray(raw.acceptanceCriteria) || raw.acceptanceCriteria.some((item) => typeof item !== 'string')) core.push('acceptanceCriteria');
  if (typeof raw.contentHash !== 'string' || !HASH.test(raw.contentHash)) core.push('contentHash');
  const other: string[] = [];
  for (const key of ['version', 'updatedAt'] as const) if (typeof raw[key] !== 'string' || raw[key] === '') other.push(key);
  if (!Array.isArray(raw.links) || raw.links.some((item) => typeof item !== 'string')) other.push('links');
  const problems = [...core, ...other].map((key) => `invalid or missing ${key}`);
  if (core.length > 0) return { record: null, problems };
  return {
    record: {
      source: raw.source as string,
      sourceId: raw.sourceId as string,
      title: raw.title as string,
      description: raw.description as string,
      acceptanceCriteria: raw.acceptanceCriteria as string[],
      contentHash: raw.contentHash as string,
      version: raw.version,
      updatedAt: raw.updatedAt,
    },
    problems,
  };
}
