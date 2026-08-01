import {
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  stableParse,
  stableStringify,
} from './hash.js';

export interface CacheEntry<T = unknown> {
  version: 2;
  key: string;
  value: T;
  createdAt: string;
}

export interface CacheStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
}

export class MemoryCache implements CacheStore {
  private readonly entries = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | undefined> {
    return this.entries.get(key) as T | undefined;
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.entries.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }
}

export class FileCache implements CacheStore {
  constructor(readonly directory: string) {}

  private path(key: string): string {
    if (!/^[a-f0-9]{16,128}$/i.test(key)) {
      throw new TypeError('Cache keys must be hexadecimal hashes.');
    }
    return join(this.directory, key.slice(0, 2), `${key}.json`);
  }

  async get<T>(key: string): Promise<T | undefined> {
    try {
      const body = await readFile(this.path(key), 'utf8');
      const entry = stableParse<CacheEntry<T>>(body);
      return entry.version === 2 && entry.key === key
        ? entry.value
        : undefined;
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: string }).code === 'ENOENT'
      ) {
        return undefined;
      }
      return undefined;
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    const path = this.path(key);
    await mkdir(dirname(path), {
      recursive: true,
      mode: 0o700,
    });
    const temporary = `${path}.${randomUUID()}.tmp`;
    const entry: CacheEntry<T> = {
      version: 2,
      key,
      value,
      createdAt: new Date().toISOString(),
    };
    try {
      await writeFile(temporary, stableStringify(entry), {
        encoding: 'utf8',
        mode: 0o600,
      });
      await rename(temporary, path);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await unlink(this.path(key)).catch(() => undefined);
  }
}

export class NullCache implements CacheStore {
  async get<T>(): Promise<T | undefined> {
    return undefined;
  }

  async set(): Promise<void> {}

  async delete(): Promise<void> {}
}
