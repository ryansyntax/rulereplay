# @rulereplay/viewer

Renders deterministic, self-contained RuleReplay finding investigations and
project reports.

```ts
import {
  renderFindingHtml,
  renderProjectHtml,
} from '@rulereplay/viewer';

const html = renderFindingHtml(finding);
const indexHtml = renderProjectHtml(project);
```

Reports contain no third-party scripts, fonts, analytics, or network
dependencies. Receipt-derived values are escaped and a hash-based Content
Security Policy is included. Finding pages include all five law-specific
views, keyboard timeline playback, state inspection, shrink decisions,
receipt/replay integrity, repair comparison, artifacts, light/dark display,
print styles, and static download. Project pages add local filtering,
recurring failures, and law history.

Requires Node.js 20.11 or newer. Licensed under MIT.
