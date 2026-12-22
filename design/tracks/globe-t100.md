# globe-t100: Globe renderer — track snapshot

- **Date:** 2026-12-22
- **Issue:** [#23](https://github.com/pablo-mayrgundter/usaciv/issues/23) · work items #74, #75, #76, #104, #105
- **Serves:** `see-210` (#5), `see-120` (#4)

## Approach

**One globe at every zoom.** The world is an orthographic globe, north up, centred on whatever the camera is looking
at. Panning spins it, and zooming in on any place keeps the globe: up close a sphere already looks like a flat map,
so nothing ever blends into a flat projection. (An earlier version bent the globe into the U.S. map's Albers as you
zoomed in near it; any blend between two projections that varies across the screen warps unevenly, and Albers smears
the Arctic and tears Russia at its cut meridian. Mapping libraries that do switch to a flat map wait until the view
spans a few degrees, where the two agree to a pixel.)

**Detailed maps are draped on the globe.** A country with a detailed map (today only the U.S. hex map, drawn in its
own Albers) keeps drawing it flat into a canvas, and WebGL drapes that canvas onto the sphere
(`web/js/render/drapeGL.js`): a grid of vertices over the canvas's box goes to the sphere through the inverse
projection, and the texture follows. It lies exactly where its places are at every zoom, fading in between 0.5× and
0.8× the home zoom, masked to its own country and a little coast with a soft edge. Hover, selection, highlights and
world-space overlays are drawn the same way, into a second draped canvas. The camera projects through the globe
(`cam.proj`), so city banners, tooltips and clicks land on the draped map. The registry of countries with detailed
maps is `DEFAULT_INSETS` in `web/js/render/worldLayer.js`.

**The camera keeps its centre in the U.S. map's km.** g, the globe's centre, is the inverse Albers of the camera
centre, so permalinks, the minimap, flights and keyboard panning keep working unchanged. It is only a label for g:
nothing is drawn in that space without going through the globe.

**An icosahedral hex grid.** The world grid is a geodesic grid of frequency 60 (36,002 cells, 12 of them pentagons),
in a canonical order that both the pipeline and the browser generate, so `worldgrid.json` carries only a level and a
country per cell (58 kB). Each cell keeps its 8-level altitude terrace (#67). Cells are drawn from their corners on
the sphere, so they tile at every zoom.

**Rendering.** Canvas 2D: every vertex is kept on the sphere and in Albers. A frame is a rotation and a horizon clamp
(points behind the globe go onto its rim, so fills stay closed). Paths are built once per view and redrawn
under the camera transform. Still frames cost about 0.1 ms; a spinning frame rebuilds in about 19 ms (headless,
software raster). While the globe hides the U.S. map, that map is not re-rendered.

**One 3D world (WebGL).** With WebGL, everything on the globe is one mesh (`web/js/render/terraceGL.js`): the land
is the world grid's cells, each a prism at its altitude level with a wall down to each lower neighbour, and borders
are lines along cell edges between two countries (the selected country's outline in gold). The 2D country polygons
are no longer drawn on the globe (they stay for hit-testing, labels and the no-WebGL fallback), so nothing can
disagree with the mesh: two layers that did (flat polygons under raised, screen-shifted terraces) were behind the
breaks along the 84°E cut and the warping near the rim. The camera is a real one: an orthographic globe seen from a
little south of overhead, tilting from straight down (whole globe) up to 38° at middle zooms and back to straight
down zoomed in to where the detailed maps show, the same at every place, with level-to-level height a few px at any
zoom. The vertex shader (shared by the terraces and the drape) and `frameProjection` (for labels, hit-testing and
the zoom anchor) are the same projection. Light comes from the view's upper left.

**Progressive detail for every country.** A second, 3× finer level of the world grid (`worldgrid-180.json`, cells
~40 km across) fades in over the coarse one as you zoom in, anywhere. The browser never builds the whole fine grid
(2 s, 450 MB): `web/js/geo/geodesicFace.js` builds one icosahedron face at a time from its own lattice (a cell on a
face edge is built as a piece per face). A worker (`web/js/render/fineWorker.js`) builds every face's mesh, the faces
in view first; the main thread only uploads each face's arrays to the GPU, and the coarse terraces stay under the
fine ones until every face in view has arrived. Without module workers the same builder runs on the main thread.

**Panning and zooming on the globe** are relative to the view. The globe stays north-up and turns like a
turntable: side to side spins it about its axis (so near a pole a pan circles the pole), up and down tilts it.
A wheel or pinch zoom keeps the point under the cursor fixed (an exact anchor, solved in a few steps). On the
globe the camera is not boxed in. Country outlines are split into steps of at
most 1° along the great circle, so long edges (the 84°E cut in the source data) follow the globe.

**What a second detailed map needs.** An entry in the registry and a renderer that draws it flat in any projection
with a forward and inverse: the drape takes the canvas, its box and the inverse. Nothing else is tied to its
projection.

**Without WebGL** (Canvas 2D fallback) there is no drape: the U.S. map is drawn flat over the globe, which lines up
near its centre only.

## Done (first slice)

- `pipeline/core/geodesic.py` + `web/js/geo/geodesic.js`: the grid, with parity checks (`check` points in the data,
  node test) and topology tests.
- `worldgrid.json` v2 on the icosahedral grid.
- Orthographic globe, the U.S. map draped on it, country selection (`app.selectCountry(iso3, {fly})`, a `country`
  event), selected-country outline, globe sea and rim.
- The selected country in the permalink (`country=FRA`) and a country panel: rough population and GDP, terrain by
  altitude level, Centre and Back to the U.S. (#104).
- Pan and zoom relative to the view on the globe; the zoom anchor holds the point under the cursor.
- 3D terraces in WebGL with the Canvas 2D fallback (#105).

## Next

- **A flat ↔ globe toggle** (`see-210.s1`, #37). Equal Earth is still in `web/js/geo/projection.js` for the flat mode.
- **More levels:** a third level (frequency 540, ~13 km) needs a finer DEM and finer coastlines than Natural Earth
  1:110m; with it, the U.S. map could become the finest level of one grid instead of a separate layer.
- **3D, next steps:** perspective instead of orthographic when zoomed in; the sea in WebGL too.
- **Equal-area cells (#106):** cells from a flat-face subdivision vary in area by about 1.5×. Snyder's icosahedral
  equal-area projection would even them out.

## Open decisions

- **The camera in longitude and latitude** (instead of the U.S. map's km): cleaner permalinks and no special place,
  at the cost of touching the minimap, search fly-to and the hash. Not needed for rendering any more. Owner:
  @pablo-mayrgundter
- **Tilt:** 38° at middle zooms, none zoomed in. Tune by feel, or keep some tilt up close. Owner: @pablo-mayrgundter
- **Grid frequency:** 60 (~125 km cells) balances detail against frame time in Canvas 2D.
