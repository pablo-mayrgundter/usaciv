# usaciv roadmap: going global

- **Status:** draft v0.4
- **Date:** 2026-12-04
- **Owner:** @pablo-mayrgundter
- **Baseline:** `main` at `247cc74`. Lower-48 hex map, county lenses, cities, resources, freight, City View, advisors.

## 1. Approach

This doc is a planning snapshot. It is meant to stay short and change rarely. Each epic and each track gets a
tracking issue, and the scope, stories, decisions and status live in that issue and its sub-issues. Implementation
detail goes in issues or in `design/*.md` design docs. When something ships, update its row here and close its issue
at the same time.

The direction: the map grows from the U.S. to the world. First as a country-level atlas, then as a 3D globe, then
linked by trade and migration, then reaching back through time. Over that same span it moves from a visualizer
toward a strategy game. Every number keeps a public source in the Almanac, as it does now.

### 1.1 North star: AI-native, declarative

This project was built largely by AI from the start, and the product should work the same way. We don't have to
fully realize this in every design, but it is the direction every epic and track leans toward.

- **In the UX, AI is how you get power.** At each tier you do more by working with AI, not by learning more menus.
  At 1xx you ask the map ("show wind farms near Texas oil fields") and it sets the lens, filter and camera, with
  sourced answers. At 2xx you have it build things: a new lens, a link layer, an advisor view, which you can save and
  share as a permalink. At 3xx it plays alongside you: advisors who reason over the data, opponents, and rule remixes
  you describe in words. The point is that the user feels their reach grow as they learn to direct the AI.
- **In the technology, specs over code.** Where a feature can be data, make it data: a declarative schema the app
  interprets, rather than imperative code for each case. `lenses.json` is already this: a lens is data, a scale, a
  ramp, a source and a description, with no code. We generalize that to layers, filters, panels, advisor views,
  pipeline sources and, later, game rules. Specs are what the AI writes and what users remix, and they are safe
  because they are validated against a schema, not executed.
- **Two invariants keep this honest:**
  1. **Everything the UI can do is a command**, with a typed schema, and the URL hash serializes it. Users, AI and
     permalinks all drive the app the same way. This mostly exists already in the `app.*` API and the hash keys.
  2. **Every number keeps a source.** AI answers cite the Almanac sources, just as the UI does.

## 2. Status legend

⚪ not started · 🟡 in progress · 🟢 shipped · ⏸ parked

### 2.1 Tier rubric (UX bar)

| Range | Milestone | The bar | With AI, the user can… |
|---|---|---|---|
| 1xx | **Atlas** | Reads right at a glance. The world looks as finished as the U.S. does now: country colours and lenses at the large view, a tooltip and panel for every country, every number sourced. | **Ask:** say what they want to see, and get the view plus a sourced answer. |
| 2xx | **Explorer** | Fun to dig into. Links between places (trade, migration), switching between 2D and 3D, a time slider, permalinks for all of it. Information density comparable to the trade-partners infographic. | **Make:** have new lenses, layers and views built as specs, then save, remix and share them. |
| 3xx | **Game** | Playable. A start year, nations with yields and relations, turns, and decisions that feed back into the numbers. | **Play:** play with AI advisors and opponents, and change the rules by describing them. |

A row's ID shows its tier, so `see-110` is part of the Atlas bar.

## 3. Status overview

### 3.1 Epics

| Verb | ID | Name | Status | Phase | Tracks | Issue |
|---|---|---|---|---|---|---|
| See | `see-110` | World map, country level, in the current 2D style | ⚪ | A | `geo-t100` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/3" target="_blank" rel="noopener noreferrer">#3</a> |
| See | `see-120` | U.S. stays the detailed region: seamless zoom from world to the county hexes | ⚪ | A | `geo-t100` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/4" target="_blank" rel="noopener noreferrer">#4</a> |
| See | `see-210` | 3D globe with a fluid 2D↔3D transition (as in netmap) | ⚪ | D | `globe-t100` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/5" target="_blank" rel="noopener noreferrer">#5</a> |
| See | `see-220` | Real terrain (DEM) on a WGS84 globe | ⚪ | Post | `globe-t200` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/6" target="_blank" rel="noopener noreferrer">#6</a> |
| Compare | `cmp-110` | Country stats colouring the map at the large view, like U.S. states today | ⚪ | B | `data-t100` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/7" target="_blank" rel="noopener noreferrer">#7</a> |
| Compare | `cmp-120` | Country panel and Almanac pages (top-line economy, people, sources) | ⚪ | B | `data-t100` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/8" target="_blank" rel="noopener noreferrer">#8</a> |
| Connect | `link-210` | Trade-partner links: arcs, top partner per place, infographic-level density | ⚪ | C | `link-t100` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/9" target="_blank" rel="noopener noreferrer">#9</a> |
| Connect | `link-220` | Migration links: existing ACS foreign-born origins tied to the origin countries | ⚪ | C | `link-t100` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/10" target="_blank" rel="noopener noreferrer">#10</a> |
| Connect | `link-230` | Build-out priority: BFS over the largest trading partners, starting from the U.S. | ⚪ | C | `link-t100` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/11" target="_blank" rel="noopener noreferrer">#11</a> |
| Rewind | `time-210` | Decade slider: country stats back to 1950 | ⚪ | E | `hist-t100` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/12" target="_blank" rel="noopener noreferrer">#12</a> |
| Rewind | `time-220` | Back to the world wars: 1910s–1940s economies on that decade's borders | ⚪ | E | `hist-t200` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/13" target="_blank" rel="noopener noreferrer">#13</a> |
| Ask | `ask-110` | Ask the map: natural language to a view (lens, filter, camera, selection), plus a sourced answer | ⚪ | B | `ai-t100`, `ai-t200` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/14" target="_blank" rel="noopener noreferrer">#14</a> |
| Ask | `ask-210` | Make with AI: new lenses, layers and advisor views generated as specs, saved and shared by permalink | ⚪ | C | `spec-t100`, `ai-t100` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/15" target="_blank" rel="noopener noreferrer">#15</a> |
| Ask | `ask-310` | Play with AI: advisors and opponents that reason over the data, rule remixes described in words | ⚪ | F | `game-t100`, `ai-t200` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/16" target="_blank" rel="noopener noreferrer">#16</a> |
| Apps | `apps-110` | Apps sidebar: a right sidebar of apps running in sandboxed iframes, with a few examples we make | ⚪ | C | `apps-t100` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/17" target="_blank" rel="noopener noreferrer">#17</a> |
| Apps | `apps-120` | App API and MCP server: apps and outside agents drive the map through the same command surface | ⚪ | C | `apps-t100`, `ai-t100` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/18" target="_blank" rel="noopener noreferrer">#18</a> |
| Play | `game-310` | Game setup: nations, yields, relations, a start year | ⚪ | F | `game-t100` | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/19" target="_blank" rel="noopener noreferrer">#19</a> |

### 3.2 Tracks

| ID | Name | Status | Phase | Issue | Docs | Unblocks |
|---|---|---|---|---|---|---|
| `geo-t100` | World geometry: Natural Earth admin-0, a world projection, a coarse world hex grid alongside the U.S. grid | ⚪ | A | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/20" target="_blank" rel="noopener noreferrer">#20</a> | — | `see-110`, `see-120`, `cmp-110` |
| `data-t100` | Country data pipeline: World Bank WDI, IMF WEO, CIA World Factbook, UN population. Same contract style as `docs/DATA_CONTRACTS.md` | ⚪ | B | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/21" target="_blank" rel="noopener noreferrer">#21</a> | — | `cmp-110`, `cmp-120` |
| `link-t100` | Link data: bilateral trade (IMF DOTS, UN Comtrade or CEPII BACI), U.S. metro exports (ITA), migration (UN DESA migrant stock, ACS) | ⚪ | C | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/22" target="_blank" rel="noopener noreferrer">#22</a> | — | `link-210`–`230` |
| `globe-t100` | Renderer: projection abstraction, globe view, animated morph between flat and globe | ⚪ | D | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/23" target="_blank" rel="noopener noreferrer">#23</a> | design doc TBD | `see-210` |
| `globe-t200` | Globe terrain: global DEM tiles, level of detail | ⚪ | Post | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/24" target="_blank" rel="noopener noreferrer">#24</a> | — | `see-220` |
| `hist-t100` | Historical series: Maddison Project (GDP and population back to 1820), WDI from 1960, IMF DOTS from 1948 | ⚪ | E | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/25" target="_blank" rel="noopener noreferrer">#25</a> | — | `time-210` |
| `hist-t200` | Historical borders: CShapes 2.0 (state borders 1886–2019), Correlates of War trade (1870–2014) | ⚪ | E | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/26" target="_blank" rel="noopener noreferrer">#26</a> | — | `time-220` |
| `spec-t100` | View specs: generalize the `lenses.json` pattern to layers, filters, panels and advisor views, with JSON Schemas. Builtins become specs where they can | ⚪ | A | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/27" target="_blank" rel="noopener noreferrer">#27</a> | design doc TBD | `ask-210`; new world lenses start life as specs |
| `ai-t100` | Command surface: every UI action as a typed command (from the `app.*` API and the hash keys), exposed as tools to a model | ⚪ | B | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/28" target="_blank" rel="noopener noreferrer">#28</a> | — | `ask-110`, `ask-210` |
| `ai-t200` | Grounding: retrieval over the `data/` files and `sources.json`, with citations required and checks that numbers match the data | ⚪ | B | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/29" target="_blank" rel="noopener noreferrer">#29</a> | — | `ask-110`, `ask-310` |
| `ai-t300` | Model access: OpenRouter, mixing free and paid models from small to frontier, plus bring-your-own-key | ⚪ | B | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/30" target="_blank" rel="noopener noreferrer">#30</a> | — | `ask-110`, `ask-210`, `ask-310` |
| `apps-t100` | Apps runtime: iframe sandbox, a postMessage bridge to the command surface, permissions, an MCP server that wraps the same commands | ⚪ | C | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/31" target="_blank" rel="noopener noreferrer">#31</a> | design doc TBD | `apps-110`, `apps-120` |
| `game-t100` | Game model: nation state, turn loop, yields from real data, relations from trade links. Rules as data (specs), so they can be remixed | ⚪ | F | <a href="https://github.com/pablo-mayrgundter/usaciv/issues/32" target="_blank" rel="noopener noreferrer">#32</a> | design doc TBD | `game-310`, `ask-310` |

## 4. Plan

### Phase A: The world on the map
**Goal:** zoom out past the U.S. and see every country, drawn in the same painted style.
- `geo-t100`: admin-0 shapes, a world projection, and a coarse hex grid. The U.S. keeps its detailed grid as an inset.
- `see-110`, `see-120`: country fills, names and borders. Zooming in hands off smoothly to the existing U.S. map.
- `spec-t100`: write the view-spec schemas now, so the world's lenses and layers are specs from day one.

**Exit:** a permalink at world zoom shows every country labelled and coloured, and zooming in reaches the county hexes with no seam.

### Phase B: Country numbers
**Goal:** the world view reads the way the U.S. view does now.
- `data-t100`: top-line stats per country (population, GDP, GDP per capita, sector mix, trade share), each with its source.
- `cmp-110`, `cmp-120`: country lenses, the top-bar yields at world scope, a country panel, Almanac pages.
- `ask-110`: an "Ask" box. The model gets the command tools and the sources, and answers by changing the view and citing numbers.

**Exit:** every country has a panel and at least the Population, Gold (GDP) and Income lenses, all sourced in the Almanac. "Show me X" works for any built-in lens, filter or place.

### Phase C: Links
**Goal:** see who trades with whom and where people come from.
- `link-210`: arcs to each place's top export partner. The reference for density is the "U.S. cities and their biggest export partners" infographic: a partner flag per metro, sized by value.
- `link-220`: migration flows, starting from the ACS origin data already in the City View.
- `link-230`: rank countries by a BFS over the largest trade links out of the U.S. That ranking decides which countries get built out in more detail next (subnational data, cities), and later which nations the game starts with.

- `apps-110`, `apps-120`: the apps sidebar and its API/MCP. Code that a spec can't express goes here, in a sandbox.
- `ask-210`: "make a lens of exports per capita" produces a validated spec that renders and lives in the permalink.

**Exit:** a ranked country list is checked in, and the top 10 have trade and migration links on the map. A user-made spec can be shared by link.

### Phase D: Globe
**Goal:** one button flips between the flat map and a globe, with a continuous animation, not a cut.
- `globe-t100`: a projection layer under the renderer. Interpolate the projection for the morph (as in netmap).

**Exit:** the 2D↔3D switch animates smoothly at 60 fps on a laptop, and the permalink keeps the mode.

### Phase E: Time
**Goal:** move a slider decade by decade and watch the world economy change, back to the world wars.
- `hist-t100`: decade series from Maddison and WDI. `hist-t200`: borders for each decade, and historical trade.

**Exit:** 1940, 1970 and 2020 each render with that decade's borders and sourced GDP and population.

### Phase F: Game sketch
**Goal:** find out what a strategy game looks like at this data density.
- `game-t100`: a design doc first. Pick a start year (e.g. 1939 or 1950), nations from the `link-230` ranking, and yields and relations from the real data. Rules are specs.
- `ask-310`: AI advisors and an AI opponent on the same command surface the player uses.

**Exit:** the design doc is agreed, and a throwaway prototype plays a few turns.

## 5. Post-MVP backlog

1. Real DEM terrain on the globe (`see-220`).
2. Subnational detail (provinces and cities) for the top-ranked countries.
3. Pre-1900 history.

## 6. Open questions

1. ~~A hex grid on a globe~~ **Decided (2026-12-21):** an icosahedral geodesic grid (`pipeline/core/geodesic.py`); the detailed U.S. hex map stays as the selected country's inset. See `design/tracks/globe-t100.md`.
2. How deep to go historically: are decade snapshots enough, or do some decades need yearly data?
3. Licensing: some trade data (UN Comtrade bulk) has terms that may not allow redistribution in the static `data/` files.
4. ~~Model runtime and cost~~ **Provisional:** OpenRouter, mixing free and paid models from small to frontier, plus bring-your-own-key (`ai-t300`).
5. ~~Spec safety~~ **Provisional:** specs stay data. Code that a spec can't express runs as an app in a sandboxed iframe in the apps sidebar, through the app API/MCP (`apps-110`, `apps-120`).
6. ~~How much to rewrite~~ **Provisional:** decide case by case. The pilot is one advisor view rewritten as a spec (`spec-t100`).
7. Where the upstream queue (`docs/UPSTREAM.md`) stops: the world map probably becomes fork-only.

## 7. Issues

- One issue per epic, titled `<id>: <name>`, labelled `epic`. Its stories are native sub-issues.
- One issue per track, titled `<id>: <name>`, labelled `Tracking`. Its work items are native sub-issues.
- Stories, work items and tasks follow the templates in [`tracks/tracks-rubric.md`](tracks/tracks-rubric.md). Keep them
  regular: each story's ID and acceptance lines also name its e2e test and its telemetry events.
- Agents working the queue follow [`new/agent-workflow.md`](new/agent-workflow.md).

## 8. Doc maintenance

- Every new epic or track gets its issue first, then a row here.
- Shipped rows stay as one-liners. Don't renumber IDs.
- Detail goes in issues and design docs, not here.

## Changelog

- v0.4 (2026-12-04): issue links; fixed the misplaced `ai-t300` and `apps-t100` rows.
- v0.3 (2026-12-04): provisional answers to the AI questions: OpenRouter plus BYOK; `apps-110`, `apps-120`, `apps-t100`, `ai-t300`; §7 Issues.
- v0.2 (2026-12-04): AI-native, declarative north star (§1.1); "With AI" rubric column; `ask-*` epics; `spec-t100`, `ai-t100`, `ai-t200` tracks.
- v0.1 (2026-12-04): first draft.
