export const splitPath = (path: string): string[] =>
  path
    .replace(/\[(\d+|\*)\]/g, '.$1')
    .split('.')
    .filter(Boolean);

export const pathMatches = (
  pattern: string,
  path: readonly string[],
): boolean => {
  const parts = splitPath(pattern);
  if (parts.length !== path.length) return false;
  return parts.every(
    (part, index) => part === '*' || part === path[index],
  );
};

export const pathCanMatchDescendant = (
  pattern: string,
  path: readonly string[],
): boolean => {
  const parts = splitPath(pattern);
  if (path.length > parts.length) return false;
  return path.every(
    (part, index) => parts[index] === '*' || parts[index] === part,
  );
};

export const getAtPath = (
  value: unknown,
  path: readonly string[],
): unknown => {
  let cursor = value;
  for (const segment of path) {
    if (cursor === null || cursor === undefined) return undefined;
    if (Array.isArray(cursor)) {
      cursor = cursor[Number(segment)];
    } else if (typeof cursor === 'object') {
      cursor = (cursor as Record<string, unknown>)[segment];
    } else {
      return undefined;
    }
  }
  return cursor;
};
