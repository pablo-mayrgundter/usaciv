# Upstream queue

Changes from this fork worth offering back to Andrej Karpathy's original
([karpathy.ai/usaciv](https://karpathy.ai/usaciv)). He publishes it only as `usaciv-source.zip`, not as a GitHub
repo, and his bio says he usually can't answer mail. So we collect contributions here and send them together once
there's enough to be worth his time.

Each item has a self-contained patch in [`upstream/`](upstream/) that applies to his original release (the first
commit of this repo, `e31238b`). Fork-only changes (GitHub Pages deploy, PR previews, our site URLs) are left out.

To check a patch still applies:

```bash
git worktree add ../usaciv-upstream e31238b && cd ../usaciv-upstream && git apply --check ../usaciv/docs/upstream/*.patch
```

## Queued

### 1. Resources filter menu

- **Patch:** [`upstream/0001-resources-menu.patch`](upstream/0001-resources-menu.patch) (fork commit `fe94b48`,
  merged in pablo-mayrgundter/usaciv#1)
- **Demo:** wind, solar and battery sites across the wind corridor:
  <https://pablo-mayrgundter.github.io/usaciv/#at=2323,1928,1.6&res=wind,solar,battery>
- **What:** the dock's Resources button opens a menu with a checkbox per resource type and per group (fossil &
  nuclear power, renewables & storage, oil & gas, mines; group boxes are tri-state), Select all / Select none, and the
  show/hide switch (still on R). It drives the existing `state.resourceFilter`, so advisors keep working. Hover
  tooltips follow the filter too, and the selection is kept in the permalink (`res=`).
- **Touches:** new `web/js/ui/resourceMenu.js`; small changes to `main.js`, `tooltip.js`, `style.css`,
  `index.html`, and the help and Almanac text.

## Draft note

> **Subject:** usaciv: a few additions from a fork
>
> Hi Andrej,
>
> We're working on a fork of usaciv and have built a few things you might find useful. Each one is a small,
> self-contained patch against the current usaciv-source.zip:
>
> 1. **Resources filter menu**: checkboxes per resource type and per group, Select all / none, kept in the
>    permalink. Live:
>    https://pablo-mayrgundter.github.io/usaciv/#at=2323,1928,1.6&res=wind,solar,battery
>
> Patches attached. Happy to send more if you're interested.
>
> Thanks for making this, it's a joy to drive around.
>
> Pablo

When adding an item: export its commit(s) with `git format-patch`, save the result as `upstream/000N-<name>.patch`,
check it applies on top of the earlier patches, then add a section above and a line to the draft note.
