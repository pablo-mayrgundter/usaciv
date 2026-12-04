# Tracks and issues how-to

How the work in [`../roadmap.md`](../roadmap.md) is broken down into GitHub issues. The roadmap is a snapshot; the
issues hold scope and status.

## 1. Epic, story, track, work item, task

| Kind | What it is | Issue | Parent |
|---|---|---|---|
| **Epic** | A user-facing capability (roadmap §3.1), e.g. `see-110` | `<id>: <name>`, label `epic` | — |
| **Story** | One thing a user can do, small enough to demo | `<id>.sN: <story>`, label `story` | its epic |
| **Track** | Technical work several epics depend on (roadmap §3.2), e.g. `geo-t100` | `<id>: <name>`, label `Tracking` | — |
| **Work item** | One checkable technical outcome | `<track-id>: <outcome>`, label `task` | its track, or the story it serves |
| **Task** | One step | a checkbox in a story or work item | — |

Rules:
- Work that serves one story goes under that story. Work shared by several epics goes under its track.
- Nothing stands alone: every story, work item and task has a parent.
- IDs are never reused or renumbered. A finished epic or track keeps its row and its issue.

## 2. Why stories are regular

Stories and their acceptance lines are the spine for more than planning. Each one maps one-to-one onto:

- **an e2e test:** a Playwright spec named after the story ID (`e2e/see-110.s1.spec.js`), with one `test()` per acceptance line;
- **UX telemetry:** an event named after the story ID (`see-110.s1`) fired when the user completes it, so we can see which stories people actually use;
- **AI commands:** a story's "When" step is usually a command on the command surface (`ai-t100`), so the AI and apps can do it too;
- **docs and demos:** the permalink in a story's "Demo" line is its screenshot and its Almanac/help example.

So keep the template exact. A story that doesn't fit it is usually two stories, or a work item.

## 3. Templates

### Epic issue body

```markdown
**Tier:** 1xx Atlas · **Phase:** A · **Tracks:** `geo-t100`

## What and why
One paragraph: the user outcome and why it matters.

## With AI
What the user can do with AI here, at this tier (roadmap §2.1).

## Stories
(native sub-issues)

## Open decisions
- Decision — owner
```

### Story issue body

```markdown
**Epic:** `see-110` · **Telemetry:** `see-110.s1`

As a <viewer | explorer | player>, I can <action> so that <outcome>.

## Acceptance
- [ ] Given <state>, when <action>, then <observable result>.
- [ ] …

## Demo
<permalink that shows it, once it exists>

## Tasks
- [ ] …
```

Each acceptance line is one e2e `test()`. "Then" must be observable in the page: something drawn, a panel, a URL,
or text, never an internal state.

### Track issue body

Five parts, in order: **what and why**; **status** (one dated line); **work items** (native sub-issues); **open
decisions** with owners; **related** epics, docs and PRs.

### Work item body

```markdown
**Track:** `geo-t100`

## Outcome
One checkable sentence.

## Evidence
What proves it done: a test that fails without it, a dated measurement, a CI job, or a default flipped with its kill switch named.

## Tasks
- [ ] …
```

## 4. Docs in the repo

| Kind | Where | What it holds | What it doesn't |
|---|---|---|---|
| Roadmap | `design/roadmap.md` | Tiers, epics, tracks, phases: the static plan | Status detail, checklists |
| Track snapshot | `design/tracks/<id>.md` (or `<id>/README.md` once it has design docs) | One dated page: the approach and the decisions so far | Task status |
| Design doc | `design/new/<topic>.md` | A proposal under discussion. Once settled it moves next to its track | Final status |
| Data contract | `docs/DATA_CONTRACTS.md` | The shape of every `web/data` file | Plans |

## 5. Before marking a PR ready

- It names the story or work item it advances, using `Part of #N`. Use `Closes #N` only when every acceptance line is met.
- New acceptance lines have their e2e test, and their telemetry event once that exists.
- If a row in the roadmap changed status, the roadmap is updated in the same PR.
