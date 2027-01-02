/**
 * Parses JSON and rejects duplicate object keys, which `JSON.parse` silently collapses.
 * Independent of Tokenomics by design (Evals V1 decision C2).
 */
export function parseStrictJson(text: string, label: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON in ${label}.`);
  }
  assertNoDuplicateKeys(text, label);
  return parsed;
}

/** Scans text already accepted by JSON.parse, tracking the keys of each open object. */
function assertNoDuplicateKeys(text: string, label: string): void {
  const stack: Array<Set<string> | null> = [];
  let expectingKey = false;
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (character === '"') {
      const end = findStringEnd(text, i);
      const top = stack[stack.length - 1];
      if (top && expectingKey) {
        const key = JSON.parse(text.slice(i, end + 1)) as string;
        if (top.has(key)) throw new Error(`Duplicate JSON key "${key}" in ${label}.`);
        top.add(key);
      }
      expectingKey = false;
      i = end;
    } else if (character === '{') {
      stack.push(new Set());
      expectingKey = true;
    } else if (character === '[') {
      stack.push(null);
      expectingKey = false;
    } else if (character === '}' || character === ']') {
      stack.pop();
      expectingKey = false;
    } else if (character === ',') {
      expectingKey = stack.length > 0 && stack[stack.length - 1] !== null;
    }
  }
}

function findStringEnd(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '"') return i;
  }
  return text.length - 1;
}
