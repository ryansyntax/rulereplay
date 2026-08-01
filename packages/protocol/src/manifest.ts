import {
  RULEREPLAY_WORKER_PROTOCOL,
  RULEREPLAY_WORKER_PROTOCOL_VERSION,
} from './types.js';
import type {
  GeneratorDescriptor,
  RemoteLawManifest,
  RemoteProjectManifest,
  WorkerHandshake,
} from './types.js';

const LAW_ID =
  /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;
const MAX_GENERATOR_DEPTH = 32;

const object = (
  value: unknown,
  path: string,
): Record<string, unknown> => {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    throw new TypeError(`${path} must be an object.`);
  }
  return value as Record<string, unknown>;
};

const keys = (
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
): void => {
  const unknown = Object.keys(value).find(
    key => !allowed.includes(key),
  );
  if (unknown !== undefined) {
    throw new TypeError(
      `${path} contains unexpected field "${unknown}".`,
    );
  }
};

const string = (
  value: unknown,
  path: string,
): string => {
  if (
    typeof value !== 'string' ||
    value.trim() !== value ||
    value.length === 0
  ) {
    throw new TypeError(
      `${path} must be a non-empty, unpadded string.`,
    );
  }
  return value;
};

const integer = (
  value: unknown,
  path: string,
  minimum = 0,
): number => {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < minimum
  ) {
    throw new TypeError(
      `${path} must be a safe integer of at least ${String(minimum)}.`,
    );
  }
  return value;
};

const strings = (
  value: unknown,
  path: string,
  options: { readonly nonEmpty?: boolean } = {},
): string[] => {
  if (!Array.isArray(value)) {
    throw new TypeError(`${path} must be an array.`);
  }
  if (options.nonEmpty && value.length === 0) {
    throw new TypeError(`${path} must not be empty.`);
  }
  const output = value.map((item, index) =>
    string(item, `${path}[${String(index)}]`),
  );
  if (new Set(output).size !== output.length) {
    throw new TypeError(`${path} must not contain duplicates.`);
  }
  return output;
};

export const validateGeneratorDescriptor = (
  value: unknown,
  path = 'generator',
  depth = 0,
): GeneratorDescriptor => {
  if (depth > MAX_GENERATOR_DEPTH) {
    throw new TypeError(
      `${path} exceeds the maximum generator depth.`,
    );
  }
  const input = object(value, path);
  const type = string(input.type, `${path}.type`);
  if (type === 'constant') {
    keys(input, ['type', 'value'], path);
    if (!Object.hasOwn(input, 'value')) {
      throw new TypeError(`${path}.value is required.`);
    }
    return {
      type,
      value: input.value,
    };
  }
  if (type === 'boolean' || type === 'uuid' || type === 'web-url') {
    keys(input, ['type'], path);
    return { type };
  }
  if (type === 'integer' || type === 'float') {
    keys(input, ['type', 'min', 'max'], path);
    const min =
      type === 'integer'
        ? integer(input.min, `${path}.min`, Number.MIN_SAFE_INTEGER)
        : input.min;
    const max =
      type === 'integer'
        ? integer(input.max, `${path}.max`, Number.MIN_SAFE_INTEGER)
        : input.max;
    if (
      typeof min !== 'number' ||
      typeof max !== 'number' ||
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      min > max
    ) {
      throw new TypeError(
        `${path} requires a finite min less than or equal to max.`,
      );
    }
    return { type, min, max } as GeneratorDescriptor;
  }
  if (type === 'string') {
    keys(
      input,
      ['type', 'minLength', 'maxLength', 'alphabet'],
      path,
    );
    const minLength = integer(
      input.minLength,
      `${path}.minLength`,
    );
    const maxLength = integer(
      input.maxLength,
      `${path}.maxLength`,
    );
    if (minLength > maxLength) {
      throw new TypeError(
        `${path}.minLength must not exceed maxLength.`,
      );
    }
    const alphabet =
      input.alphabet === undefined
        ? undefined
        : string(input.alphabet, `${path}.alphabet`);
    if (
      alphabet !== undefined &&
      new Set([...alphabet]).size !== [...alphabet].length
    ) {
      throw new TypeError(
        `${path}.alphabet must contain unique characters.`,
      );
    }
    return {
      type,
      minLength,
      maxLength,
      ...(alphabet === undefined ? {} : { alphabet }),
    };
  }
  if (type === 'array') {
    keys(
      input,
      ['type', 'items', 'minLength', 'maxLength'],
      path,
    );
    const minLength = integer(
      input.minLength,
      `${path}.minLength`,
    );
    const maxLength = integer(
      input.maxLength,
      `${path}.maxLength`,
    );
    if (minLength > maxLength) {
      throw new TypeError(
        `${path}.minLength must not exceed maxLength.`,
      );
    }
    return {
      type,
      items: validateGeneratorDescriptor(
        input.items,
        `${path}.items`,
        depth + 1,
      ),
      minLength,
      maxLength,
    };
  }
  if (type === 'record') {
    keys(input, ['type', 'fields'], path);
    const fields = object(
      input.fields,
      `${path}.fields`,
    );
    return {
      type,
      fields: Object.fromEntries(
        Object.entries(fields).map(([name, field]) => [
          string(name, `${path}.fields key`),
          validateGeneratorDescriptor(
            field,
            `${path}.fields.${name}`,
            depth + 1,
          ),
        ]),
      ),
    };
  }
  if (type === 'tuple') {
    keys(input, ['type', 'items'], path);
    if (!Array.isArray(input.items)) {
      throw new TypeError(`${path}.items must be an array.`);
    }
    return {
      type,
      items: input.items.map((item, index) =>
        validateGeneratorDescriptor(
          item,
          `${path}.items[${String(index)}]`,
          depth + 1,
        ),
      ),
    };
  }
  if (type === 'one-of') {
    keys(input, ['type', 'variants'], path);
    if (
      !Array.isArray(input.variants) ||
      input.variants.length === 0
    ) {
      throw new TypeError(
        `${path}.variants must be a non-empty array.`,
      );
    }
    return {
      type,
      variants: input.variants.map((item, index) =>
        validateGeneratorDescriptor(
          item,
          `${path}.variants[${String(index)}]`,
          depth + 1,
        ),
      ),
    };
  }
  if (type === 'option') {
    keys(
      input,
      ['type', 'value', 'nil', 'frequency'],
      path,
    );
    const frequency =
      input.frequency === undefined
        ? undefined
        : input.frequency;
    if (
      frequency !== undefined &&
      (typeof frequency !== 'number' ||
        !Number.isFinite(frequency) ||
        frequency <= 0 ||
        frequency >= 1)
    ) {
      throw new TypeError(
        `${path}.frequency must be greater than zero and less than one.`,
      );
    }
    return {
      type,
      value: validateGeneratorDescriptor(
        input.value,
        `${path}.value`,
        depth + 1,
      ),
      ...(Object.hasOwn(input, 'nil')
        ? { nil: input.nil }
        : {}),
      ...(frequency === undefined ? {} : { frequency }),
    };
  }
  throw new TypeError(
    `${path}.type "${type}" is unsupported.`,
  );
};

const callbacks = <
  TRequired extends string,
  TOptional extends string,
>(
  value: unknown,
  required: readonly TRequired[],
  optional: readonly TOptional[],
  path: string,
): Record<TRequired, string> &
  Partial<Record<TOptional, string>> => {
  const input = object(value, path);
  keys(input, [...required, ...optional], path);
  const output: Record<string, string> = {};
  for (const name of required) {
    output[name] = string(input[name], `${path}.${name}`);
  }
  for (const name of optional) {
    if (input[name] !== undefined) {
      output[name] = string(input[name], `${path}.${name}`);
    }
  }
  return output as Record<TRequired, string> &
    Partial<Record<TOptional, string>>;
};

const validateLaw = (
  value: unknown,
  path: string,
): RemoteLawManifest => {
  const input = object(value, path);
  const kind = string(input.kind, `${path}.kind`);
  const common = [
    'protocolVersion',
    'kind',
    'id',
    'description',
    'given',
    'tags',
    'covers',
    'tiers',
    'source',
    'behaviorFingerprint',
  ];
  const kindFields: Record<string, readonly string[]> = {
    invariant: ['callbacks'],
    metamorph: ['callbacks', 'transformations'],
    parity: ['callbacks', 'authorities'],
    atomic: ['callbacks', 'failAt'],
    race: ['callbacks', 'contenders', 'schedule'],
  };
  const allowed = kindFields[kind];
  if (allowed === undefined) {
    throw new TypeError(
      `${path}.kind "${kind}" is unsupported.`,
    );
  }
  keys(input, [...common, ...allowed], path);
  if (input.protocolVersion !== 1) {
    throw new TypeError(
      `${path}.protocolVersion must be 1.`,
    );
  }
  const id = string(input.id, `${path}.id`);
  if (!LAW_ID.test(id)) {
    throw new TypeError(`${path}.id is malformed.`);
  }
  const base = {
    protocolVersion: 1 as const,
    kind,
    id,
    given: validateGeneratorDescriptor(
      input.given,
      `${path}.given`,
    ),
    ...(input.description === undefined
      ? {}
      : {
          description: string(
            input.description,
            `${path}.description`,
          ),
        }),
    ...(input.tags === undefined
      ? {}
      : { tags: strings(input.tags, `${path}.tags`) }),
    ...(input.covers === undefined
      ? {}
      : { covers: strings(input.covers, `${path}.covers`) }),
    ...(input.source === undefined
      ? {}
      : { source: string(input.source, `${path}.source`) }),
    ...(input.behaviorFingerprint === undefined
      ? {}
      : {
          behaviorFingerprint: input.behaviorFingerprint,
        }),
  };
  if (input.tiers !== undefined) {
    const tiers = object(input.tiers, `${path}.tiers`);
    Object.assign(base, {
      tiers: Object.fromEntries(
        Object.entries(tiers).map(([name, raw]) => {
          const tier = object(
            raw,
            `${path}.tiers.${name}`,
          );
          keys(tier, ['runs', 'promote'], `${path}.tiers.${name}`);
          const promote = tier.promote;
          if (
            promote !== undefined &&
            ![
              'always',
              'minimal-counterexamples',
              'confirmed-postgres-failures',
              'never',
            ].includes(String(promote))
          ) {
            throw new TypeError(
              `${path}.tiers.${name}.promote is invalid.`,
            );
          }
          return [
            string(name, `${path}.tiers key`),
            {
              ...(tier.runs === undefined
                ? {}
                : {
                    runs: integer(
                      tier.runs,
                      `${path}.tiers.${name}.runs`,
                      1,
                    ),
                  }),
              ...(promote === undefined ? {} : { promote }),
            },
          ];
        }),
      ),
    });
  }
  if (kind === 'invariant') {
    return {
      ...base,
      kind,
      callbacks: callbacks(
        input.callbacks,
        ['run', 'must'],
        ['observe'],
        `${path}.callbacks`,
      ),
    };
  }
  if (kind === 'metamorph') {
    return {
      ...base,
      kind,
      transformations: strings(
        input.transformations,
        `${path}.transformations`,
        { nonEmpty: true },
      ),
      callbacks: callbacks(
        input.callbacks,
        ['change', 'run', 'must'],
        ['observe'],
        `${path}.callbacks`,
      ),
    };
  }
  if (kind === 'parity') {
    const authorities = object(
      input.authorities,
      `${path}.authorities`,
    );
    if (Object.keys(authorities).length < 2) {
      throw new TypeError(
        `${path}.authorities requires at least two entries.`,
      );
    }
    return {
      ...base,
      kind,
      authorities: Object.fromEntries(
        Object.entries(authorities).map(
          ([name, callback]) => [
            string(name, `${path}.authorities key`),
            string(
              callback,
              `${path}.authorities.${name}`,
            ),
          ],
        ),
      ),
      callbacks: callbacks(
        input.callbacks,
        ['must'],
        ['observe'],
        `${path}.callbacks`,
      ),
    };
  }
  if (kind === 'atomic') {
    return {
      ...base,
      kind,
      failAt: strings(
        input.failAt,
        `${path}.failAt`,
        { nonEmpty: true },
      ),
      callbacks: callbacks(
        input.callbacks,
        ['act', 'observe', 'must'],
        ['reset'],
        `${path}.callbacks`,
      ),
    };
  }

  const contenders = object(
    input.contenders,
    `${path}.contenders`,
  );
  keys(
    contenders,
    ['count', 'isWinner'],
    `${path}.contenders`,
  );
  const schedule =
    input.schedule === undefined
      ? undefined
      : (() => {
          const raw = object(
            input.schedule,
            `${path}.schedule`,
          );
          keys(
            raw,
            ['version', 'name', 'timeoutMs', 'turns'],
            `${path}.schedule`,
          );
          if (raw.version !== 1 || !Array.isArray(raw.turns)) {
            throw new TypeError(
              `${path}.schedule is malformed.`,
            );
          }
          return {
            version: 1 as const,
            name: string(
              raw.name,
              `${path}.schedule.name`,
            ),
            timeoutMs: integer(
              raw.timeoutMs,
              `${path}.schedule.timeoutMs`,
              1,
            ),
            turns: raw.turns.map((turn, index) => {
              const current = object(
                turn,
                `${path}.schedule.turns[${String(index)}]`,
              );
              keys(
                current,
                ['contender', 'checkpoint'],
                `${path}.schedule.turns[${String(index)}]`,
              );
              return {
                contender: integer(
                  current.contender,
                  `${path}.schedule.turns[${String(index)}].contender`,
                ),
                checkpoint: string(
                  current.checkpoint,
                  `${path}.schedule.turns[${String(index)}].checkpoint`,
                ),
              };
            }),
          };
        })();
  return {
    ...base,
    kind: 'race',
    contenders: {
      count: integer(
        contenders.count,
        `${path}.contenders.count`,
        2,
      ),
      ...(contenders.isWinner === undefined
        ? {}
        : {
            isWinner: string(
              contenders.isWinner,
              `${path}.contenders.isWinner`,
            ),
          }),
    },
    ...(schedule === undefined ? {} : { schedule }),
    callbacks: callbacks(
      input.callbacks,
      ['act', 'observe', 'must'],
      [],
      `${path}.callbacks`,
    ),
  };
};

export const validateProjectManifest = (
  value: unknown,
): RemoteProjectManifest => {
  const input = object(value, 'manifest');
  keys(
    input,
    [
      'protocolVersion',
      'project',
      'runtime',
      'fingerprint',
      'laws',
    ],
    'manifest',
  );
  if (input.protocolVersion !== 1) {
    throw new TypeError(
      'manifest.protocolVersion must be 1.',
    );
  }
  const runtime = object(input.runtime, 'manifest.runtime');
  keys(
    runtime,
    ['language', 'version', 'framework'],
    'manifest.runtime',
  );
  if (!Array.isArray(input.laws)) {
    throw new TypeError('manifest.laws must be an array.');
  }
  const laws = input.laws.map((law, index) =>
    validateLaw(
      law,
      `manifest.laws[${String(index)}]`,
    ),
  );
  const ids = laws.map(law => law.id);
  if (new Set(ids).size !== ids.length) {
    throw new TypeError(
      'manifest.laws contains duplicate law ids.',
    );
  }
  return {
    protocolVersion: 1,
    project: string(input.project, 'manifest.project'),
    runtime: {
      language: string(
        runtime.language,
        'manifest.runtime.language',
      ),
      version: string(
        runtime.version,
        'manifest.runtime.version',
      ),
      ...(runtime.framework === undefined
        ? {}
        : {
            framework: string(
              runtime.framework,
              'manifest.runtime.framework',
            ),
          }),
    },
    fingerprint: string(
      input.fingerprint,
      'manifest.fingerprint',
    ),
    laws,
  };
};

export const validateWorkerHandshake = (
  value: unknown,
): WorkerHandshake => {
  const input = object(value, 'handshake');
  keys(
    input,
    [
      'protocol',
      'version',
      'runtime',
      'capabilities',
    ],
    'handshake',
  );
  if (
    input.protocol !== RULEREPLAY_WORKER_PROTOCOL ||
    input.version !== RULEREPLAY_WORKER_PROTOCOL_VERSION
  ) {
    throw new TypeError(
      'handshake uses an unsupported RuleReplay worker protocol.',
    );
  }
  const runtime = object(
    input.runtime,
    'handshake.runtime',
  );
  keys(
    runtime,
    ['language', 'version'],
    'handshake.runtime',
  );
  return {
    protocol: RULEREPLAY_WORKER_PROTOCOL,
    version: RULEREPLAY_WORKER_PROTOCOL_VERSION,
    runtime: {
      language: string(
        runtime.language,
        'handshake.runtime.language',
      ),
      version: string(
        runtime.version,
        'handshake.runtime.version',
      ),
    },
    capabilities: strings(
      input.capabilities,
      'handshake.capabilities',
      { nonEmpty: true },
    ),
  };
};
