import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadEnvFile } from '../env.js';
import { loadJiraConfig, getIssue } from '../integrations/jira/jira-adapter.js';
import { normalizeJiraIssue } from './normalizer.js';
import type { NormalizedRequirement } from './model.js';
import {
  formatDeltaRecord,
  parseDeltaRecord,
  resolveRequirementDelta,
  type RequirementDeltaRecord,
} from '../change-detection/delta-record.js';

loadEnvFile();

interface CliArgs {
  source: 'jira';
  id: string;
}

function parseArgs(argv: string[]): CliArgs {
  const get = (flag: string) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const source = get('--source');
  const id = get('--id');
  if (source !== 'jira') {
    throw new Error('Usage: analyze-requirement --source jira --id <key>');
  }
  if (!id) {
    throw new Error('Missing --id <key>');
  }
  return { source, id };
}

async function fetchNormalized(args: CliArgs): Promise<NormalizedRequirement> {
  const issue = await getIssue(loadJiraConfig(), args.id);
  return normalizeJiraIssue(issue);
}

const REQUIREMENTS_FILE = 'docs/requirements.md';

function readRequirementsFile(): string {
  return existsSync(REQUIREMENTS_FILE) ? readFileSync(REQUIREMENTS_FILE, 'utf-8') : '';
}

function findPreviousEntry(content: string, source: string, sourceId: string): NormalizedRequirement | undefined {
  const marker = `<!-- requirement:${source}:${sourceId} `;
  const start = content.indexOf(marker);
  if (start === -1) return undefined;
  const end = content.indexOf('-->', start);
  const json = content.slice(start + marker.length, end).trim();
  try {
    return JSON.parse(json) as NormalizedRequirement;
  } catch {
    return undefined;
  }
}

function formatAcceptanceCriteria(criteria: string[]): string {
  if (criteria.length === 0) return '**Acceptance Criteria:** _none extracted_';
  const lines = criteria.map((c: string) => `- ${c}`).join('\n');
  return `**Acceptance Criteria:**\n${lines}`;
}

function upsertEntry(requirement: NormalizedRequirement, deltaRecord: RequirementDeltaRecord): void {
  const marker = `<!-- requirement:${requirement.source}:${requirement.sourceId} `;
  const section = [
    `### ${requirement.sourceId} (${requirement.source})`,
    '',
    `**Title:** ${requirement.title}`,
    '',
    requirement.description,
    '',
    formatAcceptanceCriteria(requirement.acceptanceCriteria),
    '',
    formatDeltaRecord(deltaRecord),
    `${marker}${JSON.stringify(requirement)} -->`,
    '',
  ].join('\n');

  let content = existsSync(REQUIREMENTS_FILE) ? readFileSync(REQUIREMENTS_FILE, 'utf-8') : '# Requirements\n\n';
  const start = content.indexOf(marker);
  if (start === -1) {
    appendFileSync(REQUIREMENTS_FILE, `\n${section}`);
    return;
  }
  const sectionStart = content.lastIndexOf('### ', start);
  const end = content.indexOf('-->', start) + '-->'.length;
  content = content.slice(0, sectionStart) + section + content.slice(end).replace(/^\n+/, '\n');
  writeFileSync(REQUIREMENTS_FILE, content);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const existing = readRequirementsFile();
  const previous = findPreviousEntry(existing, args.source, args.id);
  const recorded = parseDeltaRecord(existing, args.source, args.id);
  const current = await fetchNormalized(args);
  const { record, reused } = resolveRequirementDelta(previous, current, recorded);
  const { delta } = record;

  upsertEntry(current, record);

  console.log(`Updated ${REQUIREMENTS_FILE} for ${args.source}:${args.id}`);
  console.log(
    reused
      ? `Delta: reused recorded delta (content unchanged since ${record.fromHash ?? 'first ingest'})`
      : 'Delta: calculated',
  );
  console.log(`Impact: ${delta.impactType}`);
  if (delta.modified.length > 0) console.log(`Modified fields: ${delta.modified.join(', ')}`);
  if (delta.added.length > 0) console.log(`Added: ${delta.added.join(', ')}`);
  if (delta.removed.length > 0) console.log(`Removed: ${delta.removed.join(', ')}`);
}

try {
  await main();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : JSON.stringify(error);
  console.error(message);
  process.exit(1);
}
