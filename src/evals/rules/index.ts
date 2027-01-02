import type { RuleEvaluator } from '../evaluate.js';
import { architectureEvaluators } from './architecture.js';
import { codeReviewEvaluators } from './code-review.js';
import { designReviewEvaluators } from './design-review.js';
import { documentationEvaluators } from './documentation.js';
import { implementationEvaluators } from './implementation.js';
import { planningEvaluators } from './planning.js';
import { prEvaluators } from './pr.js';
import { repositoryEvaluators } from './repository.js';
import { requirementAnalystEvaluators } from './requirement-analyst.js';
import { orchestratorEvaluators } from './sdlc-orchestrator.js';
import { testVerificationEvaluators } from './test-verification.js';

/** One evaluator per registered rule; the engine refuses to run if any rule lacks one. */
export const RULE_EVALUATORS: ReadonlyMap<string, RuleEvaluator> = new Map(
  Object.entries({
    ...requirementAnalystEvaluators,
    ...architectureEvaluators,
    ...designReviewEvaluators,
    ...planningEvaluators,
    ...implementationEvaluators,
    ...documentationEvaluators,
    ...testVerificationEvaluators,
    ...codeReviewEvaluators,
    ...prEvaluators,
    ...orchestratorEvaluators,
    ...repositoryEvaluators,
  }),
);
