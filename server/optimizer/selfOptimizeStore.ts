import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { SelfOptimizationStatePayload } from '../../shared/types';
import {
  cloneGenome,
  DEFAULT_GUARDRAILS,
  DEFAULT_STRATEGY_GENOME,
} from './selfOptimizeLogic';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const OPTIMIZER_FILE = path.join(DATA_DIR, 'self-optimization.json');

const DEFAULT_OPTIMIZER_STATE: SelfOptimizationStatePayload = {
  activeRevisionNumber: 0,
  runsSinceLastOptimization: 0,
  genome: cloneGenome(DEFAULT_STRATEGY_GENOME),
  guardrails: { ...DEFAULT_GUARDRAILS },
  revisions: [],
};

export async function readSelfOptimizationState(): Promise<SelfOptimizationStatePayload> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(OPTIMIZER_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SelfOptimizationStatePayload>;
    return {
      activeRevisionNumber:
        typeof parsed.activeRevisionNumber === 'number' ? parsed.activeRevisionNumber : 0,
      lastOptimizedAt: parsed.lastOptimizedAt,
      runsSinceLastOptimization:
        typeof parsed.runsSinceLastOptimization === 'number'
          ? parsed.runsSinceLastOptimization
          : 0,
      genome: {
        ...cloneGenome(DEFAULT_STRATEGY_GENOME),
        ...(parsed.genome ?? {}),
        formatWeights: {
          ...DEFAULT_STRATEGY_GENOME.formatWeights,
          ...(parsed.genome?.formatWeights ?? {}),
        },
        sourceWeights: {
          ...DEFAULT_STRATEGY_GENOME.sourceWeights,
          ...(parsed.genome?.sourceWeights ?? {}),
        },
        keywordBoosts: Array.isArray(parsed.genome?.keywordBoosts)
          ? parsed.genome.keywordBoosts
          : [],
        keywordPenalties: Array.isArray(parsed.genome?.keywordPenalties)
          ? parsed.genome.keywordPenalties
          : [],
      },
      guardrails: {
        ...DEFAULT_GUARDRAILS,
        ...(parsed.guardrails ?? {}),
      },
      revisions: Array.isArray(parsed.revisions) ? parsed.revisions : [],
    };
  } catch {
    return {
      ...DEFAULT_OPTIMIZER_STATE,
      genome: cloneGenome(DEFAULT_STRATEGY_GENOME),
      guardrails: { ...DEFAULT_GUARDRAILS },
      revisions: [],
    };
  }
}

export async function writeSelfOptimizationState(
  state: SelfOptimizationStatePayload
): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmpPath = `${OPTIMIZER_FILE}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  await fs.rename(tmpPath, OPTIMIZER_FILE);
}
