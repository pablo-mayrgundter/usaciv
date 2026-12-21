# globe-t100: Globe renderer — track snapshot

- **Date:** 2026-12-21
- **Issue:** [#23](https://github.com/pablo-mayrgundter/usaciv/issues/23) · work items #74, #75, #76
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

## Done (first slice)

- `pipeline/core/geodesic.py` + `web/js/geo/geodesic.js`: the grid, with parity checks (`check` points in the data,
  node test) and topology tests.
- `worldgrid.json` v2 on the icosahedral grid.
- Orthographic globe, blend into the U.S. inset, country selection (`app.selectCountry(iso3, {fly})`, a `country`
  event), selected-country outline, globe sea and rim.

## Next

- **Selection in the permalink**, and a country panel for the selected country (#104).
- **A flat ↔ globe toggle** (`see-210.s1`, #37). Equal Earth is still in `web/js/geo/projection.js` for the flat mode.
- **3D:** the terraces as a stepped hex mesh (WebGL, #105). That also takes spin frames off the 2D canvas.
- **Equal-area cells (#106):** cells from a flat-face subdivision vary in area by about 1.5×. Snyder's icosahedral
  equal-area projection would even them out.

## Open decisions

- **Inset hand-off distance** (28°–50°) and the blend zoom range: tune by feel. Owner: @pablo-mayrgundter
- **Grid frequency:** 60 (~125 km cells) balances detail against frame time in Canvas 2D.
