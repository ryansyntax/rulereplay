import {
  realpath,
} from 'node:fs/promises';
import {
  isAbsolute,
  dirname,
  relative,
  resolve,
  sep,
} from 'node:path';

const isOutside = (
  repository: string,
  candidate: string,
): boolean => {
  const path = relative(repository, candidate);
  return (
    path === '..' ||
    path.startsWith(`..${sep}`) ||
    isAbsolute(path)
  );
};

export const resolveWithinRepository = (
  repository: string,
  input: string,
  label = 'Repository path',
): string => {
  const root = resolve(repository);
  const candidate = resolve(root, input);
  if (isOutside(root, candidate)) {
    throw new Error(
      `${label} escapes the repository root: ${input}`,
    );
  }
  return candidate;
};

/**
 * Resolves an output path and verifies that its existing parent hierarchy does
 * not leave the repository through a symlink.
 */
export const outputPathWithinRepository = async (
  repository: string,
  input: string,
  label = 'Repository output path',
): Promise<string> => {
  const root = resolve(repository);
  const candidate = resolveWithinRepository(
    root,
    input,
    label,
  );
  const canonicalRoot = await realpath(root);
  let ancestor = dirname(candidate);
  for (;;) {
    try {
      const canonicalAncestor = await realpath(ancestor);
      if (isOutside(canonicalRoot, canonicalAncestor)) {
        throw new Error(
          `${label} resolves outside the repository root: ${input}`,
        );
      }
      return candidate;
    } catch (error) {
      if (
        !error ||
        typeof error !== 'object' ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      ) {
        throw error;
      }
      const parent = dirname(ancestor);
      if (parent === ancestor) throw error;
      ancestor = parent;
    }
  }
};

export const existingPathWithinRepository = async (
  repository: string,
  input: string,
  label = 'Repository path',
): Promise<
  | {
      path: string;
      relative: string;
    }
  | undefined
> => {
  const root = resolve(repository);
  const candidate = resolveWithinRepository(
    root,
    input,
    label,
  );
  let canonicalRoot: string;
  let canonicalPath: string;
  try {
    [canonicalRoot, canonicalPath] = await Promise.all([
      realpath(root),
      realpath(candidate),
    ]);
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: string }).code === 'ENOENT'
    ) {
      return undefined;
    }
    throw error;
  }
  if (isOutside(canonicalRoot, canonicalPath)) {
    throw new Error(
      `${label} resolves outside the repository root: ${input}`,
    );
  }
  return {
    path: canonicalPath,
    relative: relative(root, candidate).split(sep).join('/'),
  };
};
