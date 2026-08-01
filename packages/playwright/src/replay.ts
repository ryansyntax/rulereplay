import {
  replayLaw,
} from '@rulereplay/core';
import type {
  AnyLaw,
  RuleReplayConfig,
  RuleReplayConfigInput,
  LawRunResult,
  Receipt,
  ReceiptStore,
  Tier,
} from '@rulereplay/core';
import {
  playwrightTier,
} from './tier.js';
import type {
  PlaywrightTierOptions,
} from './types.js';

export interface ReplayBrowserLawOptions {
  tier?: Tier;
  playwright?: PlaywrightTierOptions;
  config?: RuleReplayConfig | RuleReplayConfigInput;
  receipts?: ReceiptStore | false;
}

export const replayBrowserLaw = async (
  law: AnyLaw,
  receipt: Receipt,
  options: ReplayBrowserLawOptions = {},
): Promise<LawRunResult> =>
  replayLaw(law, receipt, {
    tier:
      options.tier ??
      playwrightTier({
        runs: 1,
        ...options.playwright,
      }),
    ...(options.config ? { config: options.config } : {}),
    ...(options.receipts === undefined
      ? {}
      : { receipts: options.receipts }),
    cache: false,
  });
