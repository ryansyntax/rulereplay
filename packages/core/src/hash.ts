import { createHash } from 'node:crypto';
import {
  stableStringify,
} from './canonical.js';

export {
  stableParse,
  stableStringify,
} from './canonical.js';

export const contentHash = (
  value: unknown,
  length = 64,
): string =>
  createHash('sha256')
    .update(stableStringify(value))
    .digest('hex')
    .slice(0, length);
