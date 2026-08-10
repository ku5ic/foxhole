---
"@ku5ic/foxhole": patch
---

Security: resolve GHSA-5p4m-2wfm-xmqj (js-yaml, high) via a lockfile-only update. Both installed instances - `@changesets/cli` -> `@changesets/read` -> `@changesets/parse` (4.3.0 -> 4.3.1) and `@changesets/cli` -> `@manypkg/get-packages` -> `read-yaml-file` (3.15.0 -> 3.15.1) - resolved within existing dependency semver ranges. No manifest changes.
