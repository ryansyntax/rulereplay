import {
  playwrightTier,
  redactBrowserLogMessage,
  safeArtifactSegment,
} from '@rulereplay/playwright';

const tier = playwrightTier({
  baseURL: 'http://127.0.0.1:3000',
});
const redacted = redactBrowserLogMessage(
  'authorization: Bearer consumer-secret',
);

if (
  tier.name !== 'browser' ||
  safeArtifactSegment(' Supplier / Detail ') !==
    'supplier-detail' ||
  redacted.includes('consumer-secret')
) {
  throw new Error(
    'Playwright tarball consumer contract drifted.',
  );
}
