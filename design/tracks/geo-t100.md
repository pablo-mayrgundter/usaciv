# geo-t100: World geometry — track snapshot

- **Date:** 2026-12-21
- **Issue:** [#20](https://github.com/pablo-mayrgundter/usaciv/issues/20) · work items #65, #66, #67
- **Serves:** `see-110` (#3), `see-120` (#4), `cmp-110` (#7)

## Approach

**One km space, two projections, blended by zoom.** The U.S. hex map lives in "map km": a spherical Albers
equal-area conic centred at 96°W, 37.5°N. The world view uses Equal Earth, also equal-area, centred on the same
meridian and placed in the same km space so the Albers centre lands on the same point. The view interpolates between
them with zoom: `blend(t) = lerp(EqualEarth, Albers, t)`, so zooming out from the U.S. eases the map into the world
with no seam. The camera, permalinks and hit testing keep working in map km. The 2D↔3D globe morph (`globe-t100`) can
use the same interpolation, with the globe as a third projection.

**Countries as lon/lat vectors, drawn live.** `countries.json` (Natural Earth 1:110m, about 10k vertices, 160 kB)
keeps lon/lat, so any projection can use it, and the browser projects it every frame under the hex map. The hex map
fades out as you zoom out and is clipped to its own rectangle, so Canada, Mexico and the rest show around it at U.S.
zoom, already in the hex map's own projection.

**Seam at the back meridian.** The world is centred on 96°W, so its edges are at 84°E. The builder cuts rings there
and writes longitudes unwrapped around 96°W, so the browser never wraps.

**Projection offsets.** The browser needs the U.S. map's Albers offsets. `world.json` will carry them as `projection`
from the next full data build on. Until then they come from `MEASURED_PROJECTION`, recovered from the current build's
own river lines to about 0.1 km.

## Done (first slice)

- #65: `natural_earth_world` source → `countries.json` builder, with tests for the seam cut and the data contract.
- #66: `web/js/geo/projection.js`, covering Equal Earth, Albers in map km and the blend, with node tests against known points.
- The world view: zooming out past the U.S. to the whole world, with flat country fills (Natural Earth MAPCOLOR7), names by LABELRANK, a country tooltip (rough Natural Earth population and GDP), and a click on the U.S. that flies home.

- #67: **coarse world hex grid with altitude terraces** (`worldgrid.json`). It uses 75 km hexes (3 × the U.S. map's) in
  Equal Earth, with a country and one of 8 altitude levels per land hex: 0 water, 1 coast, 2 plains, 3 uplands,
  4 high plains, 5 highlands, 6 mountains and 7 high mountains. The levels come from ETOPO1 every 1/3°
  (`etopo_world`). In 2D they are drawn as terraces: a fill per level, tinted by country, with each step down edged
  light toward the north-west and dark away from it. Hex corners are projected through the Equal Earth ↔ Albers
  blend, so the hexes tile at every zoom, including around the U.S. map at home zoom. Paths are built once per blend
  and redrawn under the camera transform: about 0.2 ms a frame, or 8 ms when the blend changes.

## Next

- **Superseded by the globe** (`globe-t100`, `design/tracks/globe-t100.md`): the flat Equal Earth world view and its
  hex grid became an orthographic globe with an icosahedral grid. The altitude levels carry over unchanged.

- **3D:** the terraces as a stepped hex height mesh (`globe-t100`), so 3D terrain arrives in the 1xx tier.
- **The U.S. grid's `elev`** binned into the same 8 levels, so the two grids read as one at the seam.
- **Replays** (#102): the world hex grid as the unit of a "known world" that opens event by event (the Vikings
  reference). The same per-hex known state can serve as fog of war for the game.
- `see-110.s2` (#34): painted style for world land. That includes softening the edge of the U.S. map rectangle at mid
  zoom: foreign land inside it is fogged, outside it is flat.
- **Terrain colour vs. altitude:** level 6 Greenland reads as brown mountains. It is an ice sheet, so a land-cover
  pass (ice, desert, forest) would fix it.

## Open decisions

- **Seam placement.** Centring on the U.S. puts the seam at 84°E, splitting Russia, China, India and Nepal across the
  edges. The options are to accept it (as any U.S.-centred world map does), to draw a wrapped copy of the world on
  each side, or to choose a central meridian per view. Owner: @pablo-mayrgundter
- **Antimeridian line.** Natural Earth splits Russia and Fiji at 180°. Their pieces meet mid-Pacific on this map and
  show a hairline border there. Merging them in the builder would fix it.
- **Detail.** 1:110m is enough at world zoom. Mid zooms (one continent) may want 1:50m for the nearer countries.
