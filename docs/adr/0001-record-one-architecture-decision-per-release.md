# 1. Record one architecture decision per release

Date: 2026-12-16

## Status

Accepted

## Context

Until release 1.0.8, `docs/decisions/` held ADR-001 to ADR-012 as separate files with a hand-kept index in its README. ADR-001 to ADR-011 shipped together in 1.0.0, and ADR-012 in 1.0.1. Releases 1.0.2 to 1.0.8 were patch-only security updates with no ADR. Two of them (ADR-002, ADR-005) were superseded by spec sections, and one (ADR-003) was amended in place.

Nuka UI moved to one adr-tools record per release on 2026-12-04 (its ADR 1). The author chose the same format for foxhole on 2026-12-16, during the release that moves the project to pnpm and the latest majors.

## Decision

ADRs live in `docs/adr/`, one file each, created with adr-tools (`adr new`; `.adr-dir` points at `docs/adr`).

Each release gets at most one ADR, written with `adr new` at the end of the release and titled after it. It records only an architecture decision or a change in what foxhole does for its users. A fix, a tuning, a refactor, or a follow-up to a recent decision gets no ADR, and its commit body says why.

A later release that reverses an earlier decision says so in its own ADR. When it replaces everything an earlier release ADR decided, it supersedes that ADR with `adr new -s`. ADRs are never amended.

ADR-001 to ADR-012 were consolidated on 2026-12-16 into one ADR per release that shipped them, by the first tag containing the commit that added each:

| Release | Old ADRs           | New ADR |
| ------- | ------------------ | ------- |
| 1.0.0   | ADR-001 to ADR-011 | 2       |
| 1.0.1   | ADR-012            | 3       |

Each is built from the text of the ADRs it replaces and names the same sources. Git history keeps `docs/decisions/`.

## Consequences

- A reference to an old number, such as ADR-010 in a code comment, now names the release ADR that holds it (ADR 2).
- A release with no architecture decision gets no ADR, so the numbers don't track releases one to one.
- One ADR covers several decisions, so a reader finds a decision by its heading inside the release ADR.
