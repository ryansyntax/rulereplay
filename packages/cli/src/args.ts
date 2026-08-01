export interface ParsedArguments {
  command: string;
  positionals: string[];
  options: Record<string, string | boolean>;
}

const camel = (value: string): string =>
  value.replace(/-([a-z])/g, (_, character: string) =>
    character.toUpperCase(),
  );

const kebab = (value: string): string =>
  value.replace(
    /[A-Z]/g,
    character => `-${character.toLowerCase()}`,
  );

export const parseArguments = (
  argv: readonly string[],
): ParsedArguments => {
  const [command = 'run', ...rest] = argv;
  const positionals: string[] = [];
  const options: Record<string, string | boolean> = {};

  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index];
    if (!argument) continue;
    if (argument === '--') {
      positionals.push(...rest.slice(index + 1));
      break;
    }
    if (!argument.startsWith('--')) {
      positionals.push(argument);
      continue;
    }
    const withoutPrefix = argument.slice(2);
    const equals = withoutPrefix.indexOf('=');
    if (equals >= 0) {
      const key = camel(withoutPrefix.slice(0, equals));
      options[key] = withoutPrefix.slice(equals + 1);
      continue;
    }
    const key = camel(withoutPrefix);
    const next = rest[index + 1];
    if (next && !next.startsWith('--')) {
      options[key] = next;
      index += 1;
    } else {
      options[key] = true;
    }
  }
  return { command, positionals, options };
};

export const stringOption = (
  options: ParsedArguments['options'],
  name: string,
): string | undefined => {
  const value = options[name];
  if (value === true) {
    throw new TypeError(
      `--${kebab(name)} requires a value.`,
    );
  }
  return typeof value === 'string' ? value : undefined;
};

export const numberOption = (
  options: ParsedArguments['options'],
  name: string,
): number | undefined => {
  const value = stringOption(options, name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new TypeError(
      `--${kebab(name)} requires a finite number.`,
    );
  }
  return parsed;
};

export const booleanOption = (
  options: ParsedArguments['options'],
  name: string,
): boolean => {
  const value = options[name];
  if (value === undefined) return false;
  if (typeof value === 'boolean') return value;
  return !['false', '0', 'no'].includes(value.toLowerCase());
};
