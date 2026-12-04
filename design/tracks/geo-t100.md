# geo-t100: World geometry — track snapshot

- **Date:** 2026-12-04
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

## Next

- #67: **coarse world hex grid**, so the world view shares the hex look. This is also the natural home for your
  **terraced-DEM idea**: give every world hex one of 8 altitude levels (water a slight depression at 0, coasts 1,
  plains 2, … highest mountains 7) from a global DEM (ETOPO, already used for the U.S. relief). Draw the levels as
  terraces in 2D first. In the 3D view they become a stepped hex height mesh, which brings a 3D terrain look into the
  1xx tier long before real DEM on a WGS84 globe (`globe-t200`). The U.S. grid already stores elevation per hex in
  `world.json` (`elev`), so the same 8-level binning can apply there too.
- `see-110.s2` (#34): painted style for world land. That includes softening the edge of the U.S. map rectangle at mid
  zoom: foreign land inside it is fogged, outside it is flat.

## Open decisions

- **Seam placement.** Centring on the U.S. puts the seam at 84°E, splitting Russia, China, India and Nepal across the
  edges. The options are to accept it (as any U.S.-centred world map does), to draw a wrapped copy of the world on
  each side, or to choose a central meridian per view. Owner: @pablo-mayrgundter
- **Antimeridian line.** Natural Earth splits Russia and Fiji at 180°. Their pieces meet mid-Pacific on this map and
  show a hairline border there. Merging them in the builder would fix it.
- **Detail.** 1:110m is enough at world zoom. Mid zooms (one continent) may want 1:50m for the nearer countries.
