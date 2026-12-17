# Packaging EPR obligation checker

Tells a brand which of California, Colorado and Oregon's packaging laws reach it, from last year's sales and total revenue. Each answer comes with the thresholds, the exemptions worth asking about, the dates and the penalties, and every one of those links to the law or agency page it came from with the day someone last read it.

Where credible sources disagree, as they do on when California's rules start and where Oregon's court case stands, the rules carry every side and the page shows them. We don't pick one.

```ts
import { check, RULES } from "packaging-epr-checker";

const results = check(
  { salesByState: { CA: 2_100_000, CO: 480_000, OR: 640_000 }, grossRevenueUsd: 6_800_000 },
  RULES,
);
// results[0].outcome === "applies", results[0].headline, results[0].reasons, results[0].rule.dates ...
```

`check()` is pure: no network, no clock, no storage. The rules are plain data in `src/rules.ts`, so a correction is a one-line change with a new `checkedOn` date. Run the tests with `npm test` on Node 22.6 or later.

This isn't legal advice. Rules change, and the date next to each source tells you how fresh it is.

MIT licensed.
