import type {
  ShrinkProvenance,
  ShrinkStep,
} from './types.js';

interface FastCheckShrinkDetails {
  readonly failures: readonly (readonly unknown[])[];
  readonly counterexample: readonly unknown[] | null;
  readonly counterexamplePath: string | null;
  readonly numShrinks: number;
  readonly seed: number;
}

const pathPrefix = (
  path: string,
  index: number,
): string | null => {
  const segments = path.split(':');
  if (index >= segments.length) return null;
  return segments.slice(0, index + 1).join(':');
};

const step = (
  index: number,
  path: string,
  world: unknown,
): ShrinkStep => ({
  index,
  path: pathPrefix(path, index),
  world,
});

/**
 * Converts fast-check's verbose failing chain into durable, replay-oriented
 * provenance. Verbose mode records failures only, so every entry after the
 * first is an accepted shrink rather than a rejected candidate.
 */
export const fastCheckShrinkProvenance = (
  details: FastCheckShrinkDetails,
  durationMs: number,
  capturedFailureWorlds?: readonly unknown[],
): ShrinkProvenance => {
  const path = details.counterexamplePath ?? '0';
  const worlds =
    capturedFailureWorlds?.length === details.failures.length
      ? [...capturedFailureWorlds]
      : details.failures.map(failure => failure[0]);
  const finalWorld =
    worlds.at(-1) ?? details.counterexample?.[0];

  if (worlds.length === 0) {
    const final = step(0, path, finalWorld);
    return {
      source: 'fast-check',
      complete: false,
      seed: details.seed,
      path,
      count: details.numShrinks,
      durationMs,
      initial: null,
      accepted: [],
      final: {
        ...final,
        path,
      },
    };
  }

  const steps = worlds.map((world, index) =>
    step(index, path, world),
  );
  const initial = steps[0]!;
  const accepted = steps.slice(1);
  const final = steps.at(-1)!;
  const expectedLength = details.numShrinks + 1;
  const pathSegmentCount = path.split(':').length;

  return {
    source: 'fast-check',
    complete:
      steps.length === expectedLength &&
      pathSegmentCount >= expectedLength,
    seed: details.seed,
    path,
    count: details.numShrinks,
    durationMs,
    initial,
    accepted,
    final: {
      ...final,
      path,
      world: finalWorld,
    },
  };
};

export interface SingleCaseShrinkInput {
  world: unknown;
  seed: number;
  path: string;
  durationMs?: number;
}

/**
 * Produces complete provenance for a fixed world, including replayed worlds
 * and non-arbitrary laws that do not enter fast-check's shrinker.
 */
export const singleCaseShrinkProvenance = ({
  world,
  seed,
  path,
  durationMs = 0,
}: SingleCaseShrinkInput): ShrinkProvenance => {
  const onlyStep: ShrinkStep = {
    index: 0,
    path,
    world,
  };
  return {
    source: 'single-case',
    complete: true,
    seed,
    path,
    count: 0,
    durationMs,
    initial: onlyStep,
    accepted: [],
    final: onlyStep,
  };
};
