import assert from 'node:assert/strict';
import {
  spawn,
} from 'node:child_process';
import {
  createInterface,
} from 'node:readline';
import {
  resolve,
} from 'node:path';
import {
  fileURLToPath,
} from 'node:url';
import fc from 'fast-check';
import {
  decodeProtocolValue,
  encodeProtocolValue,
} from '../packages/protocol/dist/index.js';

const root = resolve(
  fileURLToPath(new URL('..', import.meta.url)),
);
const driverPath = resolve(
  root,
  'bindings/php/tests/Conformance/codec-driver.php',
);

const option = name => {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
};
const parsePositiveInteger = (value, fallback, label) => {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${label} must be a positive safe integer.`);
  }
  return parsed;
};
const seed = parsePositiveInteger(
  option('--seed'),
  20260728,
  '--seed',
);
const runs = parsePositiveInteger(
  option('--runs'),
  1000,
  '--runs',
);

class PhpDriver {
  constructor() {
    this.sequence = 0;
    this.pending = new Map();
    this.stderr = '';
    this.child = spawn('php', [driverPath], {
      cwd: root,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stderr.on('data', chunk => {
      this.stderr += chunk.toString();
    });
    this.child.on('error', error => {
      for (const { reject } of this.pending.values()) {
        reject(error);
      }
      this.pending.clear();
    });
    this.child.on('close', code => {
      if (code === 0 && this.pending.size === 0) return;
      const error = new Error(
        `PHP conformance driver exited with ${String(code)}.\n${this.stderr}`,
      );
      for (const { reject } of this.pending.values()) {
        reject(error);
      }
      this.pending.clear();
    });
    const lines = createInterface({
      input: this.child.stdout,
      crlfDelay: Infinity,
    });
    lines.on('line', line => {
      const response = JSON.parse(line);
      const request = this.pending.get(response.id);
      if (!request) {
        throw new Error(
          `Unexpected PHP driver response ${String(response.id)}.`,
        );
      }
      this.pending.delete(response.id);
      request.resolve(response);
    });
  }

  request(operation, fields) {
    const id = `fuzz:${String(this.sequence)}`;
    this.sequence += 1;
    return new Promise((resolveRequest, rejectRequest) => {
      this.pending.set(id, {
        resolve: resolveRequest,
        reject: rejectRequest,
      });
      this.child.stdin.write(
        `${JSON.stringify({ id, operation, ...fields })}\n`,
      );
    });
  }

  async close() {
    this.child.stdin.end();
    if (this.child.exitCode !== null) return;
    await new Promise((resolveClose, rejectClose) => {
      this.child.once('close', code => {
        if (code === 0) {
          resolveClose();
        } else {
          rejectClose(
            new Error(
              `PHP conformance driver exited with ${String(code)}.\n${this.stderr}`,
            ),
          );
        }
      });
    });
  }
}

const primitiveSpec = fc.oneof(
  fc.constant({ type: 'null' }),
  fc.boolean().map(value => ({ type: 'boolean', value })),
  fc.string({ maxLength: 48 }).map(value => ({
    type: 'string',
    value,
  })),
  fc.integer({
    min: -2_000_000_000,
    max: 2_000_000_000,
  }).map(value => ({ type: 'integer', value })),
  fc.tuple(
    fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }),
    fc.integer({ min: 1, max: 10_000 }),
  ).map(([numerator, denominator]) => ({
    type: 'number',
    value: numerator / denominator,
  })),
  fc.constant({ type: 'negative-zero' }),
  fc.bigInt({
    min: -(2n ** 127n),
    max: 2n ** 127n,
  }).map(value => ({
    type: 'bigint',
    value: value.toString(),
  })),
  fc.integer({
    min: Date.UTC(1970, 0, 1),
    max: Date.UTC(2100, 11, 31),
  }).map(value => ({
    type: 'date',
    value: new Date(value).toISOString(),
  })),
  fc.uint8Array({ maxLength: 64 }).map(value => ({
    type: 'bytes',
    value: Buffer.from(value).toString('base64'),
  })),
);

const key = fc.oneof(
  fc.constantFrom(
    '$ruleReplayProtocol',
    '__proto__',
    'constructor',
    'prototype',
    'code',
    'destination',
    '同意',
  ),
  fc.string({ minLength: 1, maxLength: 18 }),
);

let spec = primitiveSpec;
for (let depth = 0; depth < 4; depth += 1) {
  const child = spec;
  spec = fc.oneof(
    { depthSize: 'small' },
    primitiveSpec,
    fc.array(child, { maxLength: 5 }).map(items => ({
      type: 'list',
      items,
    })),
    fc.uniqueArray(
      fc.tuple(key, child),
      {
        maxLength: 5,
        selector: entry => entry[0],
      },
    ).map(entries => ({
      type: 'record',
      entries,
    })),
  );
}

const nativeFromSpec = value => {
  switch (value.type) {
    case 'null':
      return null;
    case 'boolean':
    case 'string':
    case 'integer':
    case 'number':
      return value.value;
    case 'negative-zero':
      return -0;
    case 'bigint':
      return BigInt(value.value);
    case 'date':
      return new Date(value.value);
    case 'bytes':
      return Uint8Array.from(
        Buffer.from(value.value, 'base64'),
      );
    case 'list':
      return value.items.map(nativeFromSpec);
    case 'record': {
      const output = Object.create(null);
      for (const [entryKey, entryValue] of value.entries) {
        Object.defineProperty(output, entryKey, {
          configurable: true,
          enumerable: true,
          writable: true,
          value: nativeFromSpec(entryValue),
        });
      }
      return output;
    }
    default:
      throw new Error(
        `Unknown native fuzz spec ${String(value.type)}.`,
      );
  }
};

const malformedWire = fc.oneof(
  fc.string({ maxLength: 20 }).map(value => ({
    $ruleReplayProtocol: value,
  })),
  fc.string({ maxLength: 20 }).map(value => ({
    $ruleReplayProtocol: ['unknown', value],
  })),
  fc.constantFrom(
    { $ruleReplayProtocol: ['number', '0'] },
    { $ruleReplayProtocol: ['bigint', '01'] },
    { $ruleReplayProtocol: ['bigint', '-0'] },
    { $ruleReplayProtocol: ['date', '2026-01-01T00:00:00Z'] },
    { $ruleReplayProtocol: ['bytes', 'abc'] },
    { $ruleReplayProtocol: ['object', [['code', 1], ['code', 2]]] },
    { $ruleReplayProtocol: ['object', [['', true]]] },
    { $ruleReplayProtocol: ['ordinary'], extra: true },
  ),
);

const validWire = spec.map(value =>
  encodeProtocolValue(nativeFromSpec(value)),
);
const wireValue = fc.oneof(validWire, malformedWire);

const referenceTranscode = value => {
  try {
    return {
      ok: true,
      wire: encodeProtocolValue(
        decodeProtocolValue(value),
      ),
    };
  } catch {
    return { ok: false };
  }
};

const driver = new PhpDriver();
try {
  await fc.assert(
    fc.asyncProperty(spec, async value => {
      const expected = encodeProtocolValue(
        nativeFromSpec(value),
      );
      const response = await driver.request(
        'codec.encode-spec',
        { spec: value },
      );
      assert.equal(
        response.ok,
        true,
        response.error ?? 'PHP rejected a portable native value.',
      );
      assert.deepEqual(response.wire, expected);

      const transcoded = await driver.request(
        'codec.transcode',
        { value: expected },
      );
      assert.equal(
        transcoded.ok,
        true,
        transcoded.error ?? 'PHP rejected TypeScript wire output.',
      );
      assert.deepEqual(transcoded.wire, expected);
    }),
    {
      seed,
      numRuns: runs,
      endOnFailure: true,
      verbose: 1,
    },
  );

  await fc.assert(
    fc.asyncProperty(wireValue, async value => {
      const expected = referenceTranscode(value);
      const response = await driver.request(
        'codec.transcode',
        { value },
      );
      assert.equal(response.ok, expected.ok);
      if (expected.ok) {
        assert.deepEqual(response.wire, expected.wire);
      }
    }),
    {
      seed: seed ^ 0x5f3759df,
      numRuns: runs,
      endOnFailure: true,
      verbose: 1,
    },
  );
} catch (error) {
  throw new Error(
    `Differential protocol fuzzing failed (seed ${String(seed)}, runs ${String(runs)}).`,
    { cause: error },
  );
} finally {
  await driver.close();
}

console.log(
  `Differential protocol fuzzing passed: ${String(runs)} native values and ${String(runs)} wire values agreed between TypeScript and PHP (seed ${String(seed)}).`,
);
