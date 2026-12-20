# Example report

The full Markdown report from one run against a public page, with the default checks and a CI threshold:

```bash
foxhole run --url https://example.com --threshold 80
```

The score of 32 is below the threshold of 80, so this run exits 1 and would fail a CI job. Headings are shifted down one level so the report sits under this page's title. The same audit is available as JSON (`--output json`, schema in [spec/schemas.md](spec/schemas.md)), SARIF (`--output sarif`) and JUnit XML (`--output junit`).

---

## Foxhole Audit Report

**URL:** https://example.com/
**Audited:** 2026-12-18T15:30:47.621Z
**Duration:** 9.4s

### Summary

Audited 1 page with an overall score of 32 out of 100. Found 12 issues: 0 critical, 11 major, 1 minor.

### Score

**32 / 100** - Below threshold (80)
Lighthouse performance score: 100.

### Categories

| Category      | Score | Critical | Major | Minor |
| ------------- | ----- | -------- | ----- | ----- |
| Accessibility | 41    | 0        | 9     | 0     |
| Performance   | 88    | 0        | 1     | 1     |
| Semantic HTML | 90    | 0        | 1     | 0     |
| Bundle        | 100   | 0        | 0     | 0     |

### Prioritized fixes

#### 1. All page content must be contained in landmarks

**Effort:** Low | **Severity:** Major | **Category:** Accessibility

7 major accessibility findings that should be addressed.

**Fix:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.

**Docs:** [a11y/region](https://dequeuniversity.com/rules/axe/4.14/region)

Resolves: aaeb9ef49531cbcd, 3302a47896febb02, 792da433c7811a6e, 2946517a01963f6f, 98a138ec3e9629ea, 5c4ccf31906f4741, 92576a7bebbdc233

---

#### 2. Page must have one main landmark

**Effort:** Low | **Severity:** Major | **Category:** Accessibility

1 major accessibility finding that should be addressed.

**Fix:** Wrap the primary content in a single \<main\> element.

**Docs:** [a11y/landmark-one-main](https://dequeuniversity.com/rules/axe/4.14/landmark-one-main)

Resolves: 8f8e5c1716d16ea7

---

#### 3. Page should contain a level-one heading

**Effort:** Low | **Severity:** Major | **Category:** Accessibility

1 major accessibility finding that should be addressed.

**Fix:** Add one h1 that names the page's main content.

**Docs:** [a11y/page-has-heading-one](https://dequeuniversity.com/rules/axe/4.14/page-has-heading-one)

Resolves: 27ec0a3897a74f00

---

#### 4. Missing h1 element

**Effort:** Low | **Severity:** Major | **Category:** Semantic HTML

1 major semantic finding that should be addressed.

**Fix:** Add a single h1 element that describes the page content.

Resolves: b2af381557f6a6a4

---

#### 5. Reduce the depth of critical request chains

**Effort:** Medium | **Severity:** Major | **Category:** Performance

1 major perf finding that should be addressed.

**Fix:** Preload critical resources with \<link rel=preload\>, flatten dependency chains where possible, and inline the smallest critical resources to eliminate a network round-trip.

**Docs:** [perf/network-dependency-tree-insight](https://developer.chrome.com/docs/performance/insights/network-dependency-tree)

Resolves: 9c60aeb4d1b2a2ea

---

#### 6. Serve static assets with an efficient cache policy

**Effort:** Low | **Severity:** Minor | **Category:** Performance

1 minor perf finding that should be addressed.

**Fix:** Set Cache-Control: max-age=31536000, immutable on versioned static assets and use content-hashed filenames so caches can be invalidated by deploying new URLs.

**Docs:** [perf/cache-insight](https://developer.chrome.com/docs/performance/insights/cache)

Resolves: 8a7a3fff676606db

---

### Findings

#### Accessibility

##### [Major] Page must have one main landmark

The page is missing a main landmark, or has more than one.

**Page:** https://example.com/
**Selector:** `html`
**Detail:** Fix all of the following: Document does not have a main landmark
**Recommendation:** Wrap the primary content in a single \<main\> element.
**Docs:** [a11y/landmark-one-main](https://dequeuniversity.com/rules/axe/4.14/landmark-one-main)

---

##### [Major] Page should contain a level-one heading

Ensure that the page, or at least one of its frames contains a level-one heading

**Page:** https://example.com/
**Selector:** `html`
**Detail:** Fix all of the following: Page must have a level-one heading
**Recommendation:** Add one h1 that names the page's main content.
**Docs:** [a11y/page-has-heading-one](https://dequeuniversity.com/rules/axe/4.14/page-has-heading-one)

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `p[lang="en"]`
**Detail:** Fix any of the following: Some page content is not contained by landmarks
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.
**Docs:** [a11y/region](https://dequeuniversity.com/rules/axe/4.14/region)

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `p[lang="ar"]`
**Detail:** Fix any of the following: Some page content is not contained by landmarks
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.
**Docs:** [a11y/region](https://dequeuniversity.com/rules/axe/4.14/region)

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `p[lang="zh"]`
**Detail:** Fix any of the following: Some page content is not contained by landmarks
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.
**Docs:** [a11y/region](https://dequeuniversity.com/rules/axe/4.14/region)

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `p[lang="fr"]`
**Detail:** Fix any of the following: Some page content is not contained by landmarks
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.
**Docs:** [a11y/region](https://dequeuniversity.com/rules/axe/4.14/region)

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `p[lang="ru"]`
**Detail:** Fix any of the following: Some page content is not contained by landmarks
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.
**Docs:** [a11y/region](https://dequeuniversity.com/rules/axe/4.14/region)

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `p[lang="es"]`
**Detail:** Fix any of the following: Some page content is not contained by landmarks
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.
**Docs:** [a11y/region](https://dequeuniversity.com/rules/axe/4.14/region)

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `a`
**Detail:** Fix any of the following: Some page content is not contained by landmarks
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.
**Docs:** [a11y/region](https://dequeuniversity.com/rules/axe/4.14/region)

---

#### Performance

##### [Major] Reduce the depth of critical request chains

Long chains of dependent requests delay page rendering because each link must resolve before the next begins.

**Page:** https://example.com/
**Recommendation:** Preload critical resources with \<link rel=preload\>, flatten dependency chains where possible, and inline the smallest critical resources to eliminate a network round-trip.
**Docs:** [perf/network-dependency-tree-insight](https://developer.chrome.com/docs/performance/insights/network-dependency-tree)

---

##### [Minor] Serve static assets with an efficient cache policy

Static resources are served without long-lived cache headers.

**Page:** https://example.com/
**Recommendation:** Set Cache-Control: max-age=31536000, immutable on versioned static assets and use content-hashed filenames so caches can be invalidated by deploying new URLs.
**Docs:** [perf/cache-insight](https://developer.chrome.com/docs/performance/insights/cache)

---

#### Semantic HTML

##### [Major] Missing h1 element

Page has no h1 element

**Page:** https://example.com/
**Recommendation:** Add a single h1 element that describes the page content.

---

### Performance metrics

| Metric            | Value  |
| ----------------- | ------ |
| LCP               | 101ms  |
| Max Potential FID | 16ms   |
| FCP               | 79ms   |
| TBT               | 0ms    |
| CLS               | 0      |
| TTFB              | 14ms   |
| Performance score | 100    |
| Bundle size       | 1.9 KB |

### Run details

|                 |                              |
| --------------- | ---------------------------- |
| Foxhole version | 1.0.8                        |
| Node version    | v26.15.0                     |
| Platform        | darwin-arm64                 |
| Input mode      | url                          |
| Checks run      | perf, a11y, semantic, bundle |
| Duration        | 9,448ms                      |
