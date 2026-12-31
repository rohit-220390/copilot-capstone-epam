import { createJson } from './json-store.js';
import { buildOptimizationReport, type OptimizationReport } from './recommendations.js';
import type { AnalysisResult } from './analysis.js';
import type { ComparisonResult } from './comparison.js';
import type { BaselineAnnotation } from './model.js';
import { assertSnapshotName } from '../execution-store.js';
import { join } from 'node:path';

export function createOptimizationReport(reportsDir: string, name: string, analysis: AnalysisResult, comparison: ComparisonResult | null = null, now = new Date(), baselineAnnotation: BaselineAnnotation | null = null): { path: string; report: OptimizationReport } {
  assertSnapshotName(name.replace(/\.json$/, ''));
  const fileName = name.endsWith('.json') ? name : `${name}.json`;
  const report = buildOptimizationReport(analysis, comparison, now, baselineAnnotation);
  const path = join(reportsDir, fileName);
  createJson(path, report);
  return { path, report };
}
