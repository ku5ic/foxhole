# Example report

The full Markdown report from one run against a public page, with all four checks and a CI threshold:

```bash
foxhole run --url https://example.com --threshold 80
```

The score of 32 is below the threshold of 80, so this run exits 1 and would fail a CI job. Headings are shifted down one level so the report sits under this page's title. The same audit is available as JSON (`--output json`, schema in [spec/schemas.md](spec/schemas.md)), SARIF (`--output sarif`) and JUnit XML (`--output junit`).

---

## Foxhole Audit Report

**URL:** https://example.com/
**Audited:** 2026-12-18T13:28:01.667Z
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

Resolves: aaeb9ef49531cbcd, 3302a47896febb02, 792da433c7811a6e, 2946517a01963f6f, 98a138ec3e9629ea, 5c4ccf31906f4741, 92576a7bebbdc233

---

#### 2. Page must have one main landmark

**Effort:** Low | **Severity:** Major | **Category:** Accessibility

1 major accessibility finding that should be addressed.

**Fix:** Wrap the primary content in a single \<main\> element.

Resolves: 8f8e5c1716d16ea7

---

#### 3. Page should contain a level-one heading

**Effort:** Low | **Severity:** Major | **Category:** Accessibility

1 major accessibility finding that should be addressed.

**Fix:** Add one h1 that names the page's main content.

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

Resolves: 9c60aeb4d1b2a2ea

---

#### 6. Serve static assets with an efficient cache policy

**Effort:** Low | **Severity:** Minor | **Category:** Performance

1 minor perf finding that should be addressed.

**Fix:** Set Cache-Control: max-age=31536000, immutable on versioned static assets and use content-hashed filenames so caches can be invalidated by deploying new URLs.

Resolves: 8a7a3fff676606db

---

### Findings

#### Accessibility

##### [Major] Page must have one main landmark

The page is missing a main landmark, or has more than one.

**Page:** https://example.com/
**Selector:** `html`
**Recommendation:** Wrap the primary content in a single \<main\> element.

---

##### [Major] Page should contain a level-one heading

Ensure that the page, or at least one of its frames contains a level-one heading

**Page:** https://example.com/
**Selector:** `html`
**Recommendation:** Add one h1 that names the page's main content.

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `p[lang="en"]`
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `p[lang="ar"]`
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `p[lang="zh"]`
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `p[lang="fr"]`
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `p[lang="ru"]`
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `p[lang="es"]`
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.

---

##### [Major] All page content must be contained in landmarks

Content exists outside of landmark regions.

**Page:** https://example.com/
**Selector:** `a`
**WCAG:** 1.3.6
**Recommendation:** Wrap all content in landmark elements such as \<main\>, \<nav\>, \<header\>, or \<footer\>.

---

#### Performance

##### [Major] Reduce the depth of critical request chains

Long chains of dependent requests delay page rendering because each link must resolve before the next begins.

**Page:** https://example.com/
**Recommendation:** Preload critical resources with \<link rel=preload\>, flatten dependency chains where possible, and inline the smallest critical resources to eliminate a network round-trip.

---

##### [Minor] Serve static assets with an efficient cache policy

Static resources are served without long-lived cache headers.

**Page:** https://example.com/
**Recommendation:** Set Cache-Control: max-age=31536000, immutable on versioned static assets and use content-hashed filenames so caches can be invalidated by deploying new URLs.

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
| LCP               | 91ms   |
| Max Potential FID | 16ms   |
| FCP               | 68ms   |
| TBT               | 0ms    |
| CLS               | 0      |
| TTFB              | 13ms   |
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
| Duration        | 9,446ms                      |
