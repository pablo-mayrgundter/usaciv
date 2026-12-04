# Agent workflow: issue-queue burndowns with sub-agents

How we use AI agents to work through the issue queue. Status: draft, adapted from the bldrs workflow.

## 1. Roles and models

- **Coordinator** (one session, usually the strongest model): plans, keeps the queue, writes the briefs, dispatches,
  reviews what comes back, and talks to the human.
- **Sub-agents**: one per issue. Pick the model by difficulty:

| Work | Model tier |
|---|---|
| Mechanical: filing issues, renames, data refreshes from a known recipe | small (Haiku-class) |
| Normal features and fixes with a clear story | mid (Sonnet-class) |
| Diagnosis, architecture, cross-cutting refactors, renderer work | large (Opus-class) |

Smaller models need more directed briefs: exact files, exact commands, exact output format.

## 2. The dispatch brief

Every brief states:
- the issue (number and ID), and the instruction to **read the live issue thread first**, and to stop and report if the thread has changed the premise;
- the branch and its head SHA;
- the verification bar as concrete checks: which tests, which screenshots, which numbers;
- what not to touch;
- what to report back, and in what shape.

Work that touches the same branch or files is done in sequence, not in parallel. Small unrelated fixes can share
one burndown branch and land as one PR.

## 3. The rubric

1. **Read the thread first.** The issue as filed may be out of date.
2. **Evidence before causation.** Show the code path or the data that explains a bug before claiming the cause.
3. **Claim discipline.** Use `Closes #N` only when every acceptance line is met and tested.
4. **The description matches the diff.** Nothing claimed that isn't in it, and nothing in it left unmentioned.
5. **No speculative defences.** Don't add guards for cases nobody showed can happen.
6. **Tests can fail.** A new test must fail without the change. Each story acceptance line gets its e2e test (see [`../tracks/tracks-rubric.md`](../tracks/tracks-rubric.md)).
7. **Check the environment.** Verify assumptions about data, browsers and hosting by running them, not from memory.
8. **Diagnose before defending.** When a check fails, find out why before arguing it's flaky.
9. **Blast radius.** List every output the change can affect: data files, permalinks, the Almanac, the share image, the upstream patches.
10. **Report honestly.** Give exact counts: tests run, passed and skipped, and anything not done.

Specific to this project:
- **Every number keeps a source.** New data comes with its `sources.json` entry and Almanac text.
- **Prefer a spec to code** where the feature can be data (roadmap §1.1).
- **Look at it.** UI changes come back with screenshots at desktop and phone widths.

## 4. Review

- Nobody reviews their own code. Review comes from an automated reviewer where one is set up, otherwise from a fresh sub-agent given the issue and the hazards to look for, but not the author's conclusions.
- Cap review at about three rounds, then escalate to the coordinator or the human.
- One clean review pass is not by itself the signal to merge. Merging is the human's call.
- Changes to docs only skip review, unless the doc is a policy like this one.
