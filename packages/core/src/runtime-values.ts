export type RuntimeValueOperation = 'redact' | 'serialize';

export type PlainObjectKind = 'null' | 'object';

interface TypedArrayConstructor {
  readonly BYTES_PER_ELEMENT: number;
  readonly prototype: object;
  new (
    buffer: ArrayBuffer,
    byteOffset?: number,
    length?: number,
  ): ArrayBufferView;
}

export interface ArrayBufferViewType {
  readonly bytesPerElement: number | null;
  readonly create: (
    buffer: ArrayBuffer,
    byteOffset: number,
    byteLength: number,
  ) => ArrayBufferView;
  readonly name: string;
  readonly prototype: object;
}

const typedArrayConstructors: Readonly<
  Record<string, TypedArrayConstructor>
> = {
  BigInt64Array,
  BigUint64Array,
  Float32Array,
  Float64Array,
  Int8Array,
  Int16Array,
  Int32Array,
  Uint8Array,
  Uint8ClampedArray,
  Uint16Array,
  Uint32Array,
};

const typedArrayTypes = Object.entries(
  typedArrayConstructors,
).map(([name, Constructor]): ArrayBufferViewType => ({
  bytesPerElement: Constructor.BYTES_PER_ELEMENT,
  create: (buffer, byteOffset, byteLength) =>
    new Constructor(
      buffer,
      byteOffset,
      byteLength / Constructor.BYTES_PER_ELEMENT,
    ),
  name,
  prototype: Constructor.prototype,
}));

const dataViewType: ArrayBufferViewType = {
  bytesPerElement: null,
  create: (buffer, byteOffset, byteLength) =>
    new DataView(buffer, byteOffset, byteLength),
  name: 'DataView',
  prototype: DataView.prototype,
};

const bufferType: ArrayBufferViewType = {
  bytesPerElement: 1,
  create: (buffer, byteOffset, byteLength) =>
    Buffer.from(buffer, byteOffset, byteLength),
  name: 'Buffer',
  prototype: Buffer.prototype,
};

const arrayBufferViewTypes = [
  dataViewType,
  bufferType,
  ...typedArrayTypes,
] as const;

const arrayBufferViewTypesByName = new Map(
  arrayBufferViewTypes.map(type => [type.name, type]),
);

const supportedErrorPrototypes = new Set<object>([
  Error.prototype,
  EvalError.prototype,
  RangeError.prototype,
  ReferenceError.prototype,
  SyntaxError.prototype,
  TypeError.prototype,
  URIError.prototype,
  AggregateError.prototype,
]);

const objectTypeName = (value: object): string => {
  const prototype = Object.getPrototypeOf(value) as
    | object
    | null;
  if (prototype === null) return 'object';
  const constructorDescriptor =
    Object.getOwnPropertyDescriptor(prototype, 'constructor');
  if (
    constructorDescriptor === undefined ||
    !('value' in constructorDescriptor) ||
    typeof constructorDescriptor.value !== 'function'
  ) {
    return 'unknown';
  }
  const nameDescriptor = Object.getOwnPropertyDescriptor(
    constructorDescriptor.value,
    'name',
  );
  return nameDescriptor !== undefined &&
    'value' in nameDescriptor &&
    typeof nameDescriptor.value === 'string' &&
    nameDescriptor.value.length > 0
    ? nameDescriptor.value
    : 'unknown';
};

export const arrayBufferViewTypeNamed = (
  name: string,
): ArrayBufferViewType | undefined =>
  arrayBufferViewTypesByName.get(name);

export const arrayBufferViewTypeOf = (
  value: ArrayBufferView,
): ArrayBufferViewType | undefined => {
  if (value instanceof DataView) return dataViewType;
  if (Buffer.isBuffer(value)) return bufferType;
  return typedArrayTypes.find(type => {
    const Constructor =
      typedArrayConstructors[type.name];
    return (
      Constructor !== undefined &&
      value instanceof Constructor
    );
  });
};

const isArrayIndex = (
  key: string,
  length: number,
): boolean => {
  if (!/^(?:0|[1-9]\d*)$/.test(key)) return false;
  const index = Number(key);
  return (
    Number.isSafeInteger(index) &&
    index >= 0 &&
    index < length &&
    String(index) === key
  );
};

const arrayBufferIsResizable = (
  value: ArrayBuffer,
): boolean => {
  const descriptor = Object.getOwnPropertyDescriptor(
    ArrayBuffer.prototype,
    'resizable',
  );
  return (
    typeof descriptor?.get === 'function' &&
    Reflect.apply(descriptor.get, value, []) === true
  );
};

export interface RuntimeValueInspector {
  readonly assertArray: (value: unknown[]) => void;
  readonly assertArrayBufferView: (
    value: ArrayBufferView,
  ) => ArrayBufferViewType;
  readonly assertEnumerableKeys: (
    value: object,
    type: string,
    allowed?: (key: string) => boolean,
  ) => void;
  readonly assertErrorPrototype: (value: Error) => void;
  readonly assertFixedArrayBuffer: (
    value: ArrayBuffer,
  ) => void;
  readonly assertPrototype: (
    value: object,
    prototype: object,
    type: string,
  ) => void;
  readonly enumerableDataEntries: (
    value: object,
    type: string,
  ) => Array<[string, unknown]>;
  readonly plainObjectKind: (
    value: object,
  ) => PlainObjectKind;
}

/**
 * Defines the exact runtime-value boundary shared by receipt
 * serialization and redaction.
 *
 * Both operations intentionally fail closed when a value would lose
 * meaningful enumerable state or revive with a different prototype.
 */
export const createRuntimeValueInspector = (
  operation: RuntimeValueOperation,
): RuntimeValueInspector => {
  const enumerableDataEntries = (
    value: object,
    type: string,
  ): Array<[string, unknown]> => {
    const entries: Array<[string, unknown]> = [];
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(
        value,
        key,
      );
      if (!descriptor?.enumerable) continue;
      if (typeof key !== 'string') {
        throw new TypeError(
          `RuleReplay cannot ${operation} enumerable Symbol keys on ${type}.`,
        );
      }
      if (!('value' in descriptor)) {
        throw new TypeError(
          `RuleReplay cannot ${operation} enumerable accessors on ${type}.`,
        );
      }
      entries.push([key, descriptor.value]);
    }
    return entries;
  };

  const assertEnumerableKeys = (
    value: object,
    type: string,
    allowed: (key: string) => boolean = () => false,
  ): void => {
    for (const [key] of enumerableDataEntries(value, type)) {
      if (!allowed(key)) {
        throw new TypeError(
          `RuleReplay cannot ${operation} enumerable property "${key}" on ${type}.`,
        );
      }
    }
  };

  const assertPrototype = (
    value: object,
    prototype: object,
    type: string,
  ): void => {
    if (Object.getPrototypeOf(value) !== prototype) {
      throw new TypeError(
        `RuleReplay cannot ${operation} subclasses of ${type}.`,
      );
    }
  };

  const assertErrorPrototype = (value: Error): void => {
    if (
      !supportedErrorPrototypes.has(
        Object.getPrototypeOf(value),
      )
    ) {
      throw new TypeError(
        `RuleReplay cannot ${operation} subclasses of Error.`,
      );
    }
  };

  const assertFixedArrayBuffer = (
    value: ArrayBuffer,
  ): void => {
    if (arrayBufferIsResizable(value)) {
      throw new TypeError(
        `RuleReplay cannot ${operation} resizable ArrayBuffer values.`,
      );
    }
  };

  const assertArrayBufferView = (
    value: ArrayBufferView,
  ): ArrayBufferViewType => {
    const type = arrayBufferViewTypeOf(value);
    if (type === undefined) {
      throw new TypeError(
        `RuleReplay cannot ${operation} unsupported typed array "${objectTypeName(value)}".`,
      );
    }
    assertPrototype(value, type.prototype, type.name);
    const length =
      type.bytesPerElement === null
        ? 0
        : value.byteLength / type.bytesPerElement;
    assertEnumerableKeys(
      value,
      type.name,
      key => isArrayIndex(key, length),
    );
    return type;
  };

  const assertArray = (value: unknown[]): void => {
    assertPrototype(value, Array.prototype, 'Array');
    assertEnumerableKeys(
      value,
      'Array',
      key => isArrayIndex(key, value.length),
    );
  };

  const plainObjectKind = (
    value: object,
  ): PlainObjectKind => {
    const prototype = Object.getPrototypeOf(value);
    if (prototype === null) return 'null';
    if (prototype === Object.prototype) return 'object';
    throw new TypeError(
      `RuleReplay cannot ${operation} unsupported object type "${objectTypeName(value)}".`,
    );
  };

  return {
    assertArray,
    assertArrayBufferView,
    assertEnumerableKeys,
    assertErrorPrototype,
    assertFixedArrayBuffer,
    assertPrototype,
    enumerableDataEntries,
    plainObjectKind,
  };
};
