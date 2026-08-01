import { AsyncLocalStorage } from 'node:async_hooks';

export interface XStateTierEvidence {
  modelExecutions: number;
  runtimeExecutions: number;
}

export const xstateTierStorage =
  new AsyncLocalStorage<XStateTierEvidence>();

export const recordXStateTierExecution = (
  boundary: 'model' | 'runtime',
): void => {
  const evidence = xstateTierStorage.getStore();
  if (!evidence) return;
  if (boundary === 'model') {
    evidence.modelExecutions += 1;
  } else {
    evidence.runtimeExecutions += 1;
  }
};
