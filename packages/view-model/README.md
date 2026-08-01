# @rulereplay/view-model

Converts validated RuleReplay receipts and associated evidence into a stable,
law-specific presentation model.

```ts
import {
  createFindingViewModel,
  createProjectViewModel,
} from '@rulereplay/view-model';

const finding = createFindingViewModel({ receipt });
const project = createProjectViewModel({
  findings: [finding],
});
```

The package never re-runs a law or changes its verdict. Recorded, derived,
missing, redacted, and incompatible evidence remain distinguishable in the
result. Finding models cover all five law views, interactive race events,
shrink decisions, tier evidence, artifacts, integrity, and original/current
replay comparison. Project models add deterministic filtering values,
recurring failure-identity groups, and per-law history.

Requires Node.js 20.11 or newer. Licensed under MIT.
