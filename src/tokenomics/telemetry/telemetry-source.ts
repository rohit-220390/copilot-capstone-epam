import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { RawSpan } from '../model.js';
import { parseTelemetryLine, type SkippedSignal } from './span-parser.js';

export interface InvalidTelemetryLine {
  lineNumber: number;
  error: string;
}

export interface TelemetryBatch {
  /** File name only, used for provenance. */
  sourceName: string;
  /** Non-blank lines read. */
  linesRead: number;
  spans: RawSpan[];
  invalidLines: InvalidTelemetryLine[];
  /** Log/metric lines recognized and intentionally not ingested. */
  skippedSignalLines: Record<SkippedSignal, number>;
}

/**
 * Replaceable telemetry input. The file-based source below is the only implementation today;
 * a live OTLP receiver can be added later behind the same interface without touching
 * normalization, persistence, or reporting.
 */
export interface TelemetrySource {
  read(): Promise<TelemetryBatch>;
}

/** Reads a JSONL telemetry export (Copilot file exporter or OTLP/JSON collector output). */
export class JsonlFileTelemetrySource implements TelemetrySource {
  constructor(private readonly filePath: string) {}

  async read(): Promise<TelemetryBatch> {
    const content = await readFile(this.filePath, 'utf-8');
    return parseTelemetryContent(basename(this.filePath), content);
  }
}

export function parseTelemetryContent(sourceName: string, content: string): TelemetryBatch {
  const spans: RawSpan[] = [];
  const invalidLines: InvalidTelemetryLine[] = [];
  const skippedSignalLines: Record<SkippedSignal, number> = { log: 0, metric: 0 };
  let linesRead = 0;

  content.split(/\r?\n/).forEach((line, index) => {
    if (line.trim() === '') return;
    linesRead++;
    const result = parseTelemetryLine(line);
    if (!result.ok) {
      invalidLines.push({ lineNumber: index + 1, error: result.error });
      return;
    }
    spans.push(...result.spans);
    if (result.skippedSignal) skippedSignalLines[result.skippedSignal]++;
  });

  return { sourceName, linesRead, spans, invalidLines, skippedSignalLines };
}
