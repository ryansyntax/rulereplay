import assert from 'node:assert/strict';
import {
  readFile,
} from 'node:fs/promises';
import {
  spawnSync,
} from 'node:child_process';
import {
  resolve,
} from 'node:path';
import {
  fileURLToPath,
} from 'node:url';
import {
  decodeProtocolValue,
  encodeProtocolValue,
  parseProtocolMessage,
  validateProjectManifest,
  validateWorkerHandshake,
} from '../packages/protocol/dist/index.js';

const root = resolve(
  fileURLToPath(new URL('..', import.meta.url)),
);
const fixtureRoot = resolve(
  root,
  'packages/protocol/conformance/v1',
);
const driver = resolve(
  root,
  'bindings/php/tests/Conformance/codec-driver.php',
);

const load = async name =>
  JSON.parse(
    await readFile(resolve(fixtureRoot, name), 'utf8'),
  );

const nestedArray = depth => {
  let value = null;
  for (let index = 0; index < depth; index += 1) {
    value = [value];
  }
  return value;
};

const wireJson = fixture => {
  if (typeof fixture.wireJson === 'string') {
    return fixture.wireJson;
  }
  if (
    fixture.generator?.type === 'nested-array' &&
    Number.isSafeInteger(fixture.generator.depth)
  ) {
    return JSON.stringify(
      nestedArray(fixture.generator.depth),
    );
  }
  throw new Error(
    `Unknown conformance fixture encoding for ${fixture.name}.`,
  );
};

const transcodeReference = rendered => {
  const parsed = JSON.parse(rendered);
  return encodeProtocolValue(
    decodeProtocolValue(parsed),
  );
};

const expectReject = (action, label) => {
  assert.throws(action, undefined, label);
};

const runDriver = requests => {
  const result = spawnSync(
    'php',
    [driver],
    {
      cwd: root,
      encoding: 'utf8',
      input: `${requests
        .map(request => JSON.stringify(request))
        .join('\n')}\n`,
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  if (result.error) {
    throw new Error(
      'PHP 8.2–8.5 is required for protocol conformance.',
      { cause: result.error },
    );
  }
  assert.equal(
    result.status,
    0,
    `PHP conformance driver failed.\n${result.stdout}\n${result.stderr}`,
  );
  const responses = result.stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line));
  assert.equal(
    responses.length,
    requests.length,
    `Expected ${String(requests.length)} PHP driver responses, received ${String(responses.length)}.`,
  );
  return new Map(
    responses.map(response => [response.id, response]),
  );
};

const codec = await load('value-codec.json');
const messages = await load('messages.json');
const contracts = await load('contracts.json');

for (const fixture of codec.valid) {
  const rendered = wireJson(fixture);
  assert.deepEqual(
    transcodeReference(rendered),
    JSON.parse(rendered),
    `TypeScript did not preserve canonical fixture: ${fixture.name}`,
  );
}
for (const fixture of codec.invalid) {
  expectReject(
    () => transcodeReference(wireJson(fixture)),
    `TypeScript accepted invalid fixture: ${fixture.name}`,
  );
}

for (const fixture of messages.valid) {
  parseProtocolMessage(fixture.line);
}
for (const fixture of messages.invalid) {
  expectReject(
    () => parseProtocolMessage(fixture.line),
    `TypeScript accepted invalid message: ${fixture.name}`,
  );
}

for (const fixture of contracts.validHandshakes) {
  validateWorkerHandshake(fixture.value);
}
for (const fixture of contracts.invalidHandshakes) {
  expectReject(
    () => validateWorkerHandshake(fixture.value),
    `TypeScript accepted invalid handshake: ${fixture.name}`,
  );
}
for (const fixture of contracts.validManifests) {
  validateProjectManifest(fixture.value);
}
for (const fixture of contracts.invalidManifests) {
  expectReject(
    () => validateProjectManifest(fixture.value),
    `TypeScript accepted invalid manifest: ${fixture.name}`,
  );
}

const driverRequests = [
  ...codec.valid.map((fixture, index) => ({
    id: `codec-valid:${String(index)}`,
    operation: 'codec.transcode-raw',
    wireJson: wireJson(fixture),
  })),
  ...codec.invalid.map((fixture, index) => ({
    id: `codec-invalid:${String(index)}`,
    operation: 'codec.transcode-raw',
    wireJson: wireJson(fixture),
  })),
  ...messages.valid.map((fixture, index) => ({
    id: `message-valid:${String(index)}`,
    operation: 'worker.request',
    line: fixture.line,
  })),
  ...messages.invalid.map((fixture, index) => ({
    id: `message-invalid:${String(index)}`,
    operation: 'worker.request',
    line: fixture.line,
  })),
];
const driverResponses = runDriver(driverRequests);

codec.valid.forEach((fixture, index) => {
  const response = driverResponses.get(
    `codec-valid:${String(index)}`,
  );
  assert.equal(
    response?.ok,
    true,
    `PHP rejected valid codec fixture ${fixture.name}: ${response?.error ?? 'no response'}`,
  );
  assert.deepEqual(
    JSON.parse(response.wireJson),
    JSON.parse(wireJson(fixture)),
    `PHP did not preserve canonical fixture: ${fixture.name}`,
  );
});
codec.invalid.forEach((fixture, index) => {
  const response = driverResponses.get(
    `codec-invalid:${String(index)}`,
  );
  assert.equal(
    response?.ok,
    false,
    `PHP accepted invalid codec fixture: ${fixture.name}`,
  );
});
messages.valid.forEach((fixture, index) => {
  const response = driverResponses.get(
    `message-valid:${String(index)}`,
  );
  assert.equal(
    response?.ok,
    true,
    `PHP driver failed valid message fixture ${fixture.name}.`,
  );
  assert.equal(
    response.accepted,
    true,
    `PHP rejected valid message fixture: ${fixture.name}`,
  );
});
messages.invalid.forEach((fixture, index) => {
  const response = driverResponses.get(
    `message-invalid:${String(index)}`,
  );
  assert.equal(
    response?.ok,
    true,
    `PHP driver failed invalid message fixture ${fixture.name}.`,
  );
  assert.equal(
    response.accepted,
    false,
    `PHP accepted invalid message fixture: ${fixture.name}`,
  );
});

console.log(
  `Protocol conformance passed: ${String(codec.valid.length)} canonical values, ${String(codec.invalid.length)} rejected values, ${String(messages.valid.length + messages.invalid.length)} worker envelopes, and ${String(contracts.validHandshakes.length + contracts.invalidHandshakes.length + contracts.validManifests.length + contracts.invalidManifests.length)} runner contracts across TypeScript and PHP.`,
);
