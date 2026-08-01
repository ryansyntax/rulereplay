import {
  chmod,
  mkdir,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export const writePrivateFile = async (
  path: string,
  content: string | Uint8Array,
  options: {
    executable?: boolean;
  } = {},
): Promise<void> => {
  const directory = dirname(path);
  await mkdir(directory, {
    recursive: true,
    mode: 0o700,
  });
  await chmod(directory, 0o700);
  const temporary = `${path}.${randomUUID()}.tmp`;
  const mode = options.executable ? 0o700 : 0o600;
  try {
    await writeFile(temporary, content, { mode });
    await rename(temporary, path);
    await chmod(path, mode);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
};
