# globe-t100: Globe renderer — track snapshot

- **Date:** 2026-12-21
- **Issue:** [#23](https://github.com/pablo-mayrgundter/usaciv/issues/23) · work items #74, #75, #76, #104, #105
- **Serves:** `see-210` (#5), `see-120` (#4)

## Approach

**A globe you can centre anywhere.** Zoomed out, the world is an orthographic globe, centred on whatever the camera
is looking at. Panning spins it, and zooming in on any place keeps the globe (orthographic is locally flat). This
replaces the U.S.-centred flat world map, which was cut at 84°E.

**The selected country's detailed map is the inset.** One country is selected (the U.S. by default; a click on the
globe selects another and turns the globe to it). If it has a detailed map (an *inset*: today only the U.S. hex map),
zooming in on it blends the globe into that map's own projection:
`P(lon, lat) = lerp(Globe_g(lon, lat), Albers(lon, lat), t)`. The globe is placed so its centre g lands where Albers
puts it, and is turned to Albers' local north as t grows, so the two meet with no seam. The blend only engages near
the inset (fading out between 28° and 50° from its centre), so zooming in on France stays on the globe. Insets are a
registry keyed by iso3 (`DEFAULT_INSETS` in `web/js/render/worldLayer.js`), so a second country's detailed map
plugs in the same way.

**The camera stays in the inset's map km.** g is the inverse Albers of the camera centre, so permalinks, the
minimap, flights and keyboard panning keep working unchanged.

**An icosahedral hex grid.** The world grid is a geodesic grid of frequency 60 (36,002 cells, 12 of them pentagons),
in a canonical order that both the pipeline and the browser generate, so `worldgrid.json` carries only a level and a
country per cell (58 kB). Each cell keeps its 8-level altitude terrace (#67). Cells are drawn from their corners on
the sphere, so they tile at every zoom and through the blend.

**Rendering.** Canvas 2D: every vertex is kept on the sphere and in Albers. A frame is a rotation, a horizon clamp
(points behind the globe go onto its rim, so fills stay closed) and a lerp. Paths are built once per view and redrawn
under the camera transform. Still frames cost about 0.1 ms; a spinning frame rebuilds in about 19 ms (headless,
software raster). While the globe hides the U.S. map, that map is not re-rendered.

**3D terraces (WebGL).** The altitude terraces are a stepped mesh (`web/js/render/terraceGL.js`): a prism per land
cell, with a wall down to each lower neighbour. The vertex shader repeats the 2D frame projection (centre, turn,
horizon, per-vertex blend), and adds two kinds of height that fade out into the inset: radial (relief along the
rim) and an oblique lift up the screen (a few px per level, growing with the cells on screen), so south-facing
walls show everywhere, like a strategy map seen from a little south of overhead. Light comes from the view's upper
left. The mesh renders to an offscreen canvas, drawn between the country fills and the borders. The flat fills and
borders are lifted about a coast level to sit with it. Without WebGL (or after a lost context) the 2D terraces
remain.

**Panning and zooming on the globe** are relative to the view: a pan turns the globe along the view's own east and
north, and a wheel or pinch zoom keeps the point under the cursor fixed (an exact anchor, corrected for the globe
staying north-up as it turns).

**Insets: what a second country needs.** An entry in the inset registry (`DEFAULT_INSETS`: its centre and the
28°/50° hand-off distances), a detailed map in the camera's map km (today the U.S. hex map in its Albers), and
that projection's forward and inverse. The camera, the permalink `at` and the minimap all live in that map's km, so
a second inset will need either its own camera space or a shared one (an open decision below).

## Done (first slice)

- `pipeline/core/geodesic.py` + `web/js/geo/geodesic.js`: the grid, with parity checks (`check` points in the data,
  node test) and topology tests.
- `worldgrid.json` v2 on the icosahedral grid.
- Orthographic globe, blend into the U.S. inset, country selection (`app.selectCountry(iso3, {fly})`, a `country`
  event), selected-country outline, globe sea and rim.
- The selected country in the permalink (`country=FRA`) and a country panel: rough population and GDP, terrain by
  altitude level, Centre and Back to the U.S. (#104).
- Pan and zoom relative to the view on the globe; the zoom anchor holds the point under the cursor.
- 3D terraces in WebGL with the Canvas 2D fallback (#105).

## Next

- **A flat ↔ globe toggle** (`see-210.s1`, #37). Equal Earth is still in `web/js/geo/projection.js` for the flat mode.
- **3D, next steps:** a perspective (tilted) camera; move the country fills and borders into WebGL too, so a
  spinning frame does no 2D path building at all.
- **Equal-area cells (#106):** cells from a flat-face subdivision vary in area by about 1.5×. Snyder's icosahedral
  equal-area projection would even them out.

## Open decisions

- **Inset hand-off distance** (28°–50°) and the blend zoom range: tune by feel. Owner: @pablo-mayrgundter
- **Second inset's camera space:** per-inset map km, or one shared space (for example the globe's own). Owner:
  @pablo-mayrgundter
- **Grid frequency:** 60 (~125 km cells) balances detail against frame time in Canvas 2D.
