"""worldgrid.json builder: the icosahedral world grid, its countries and altitude levels (roadmap geo-t100, globe-t100)."""

import unittest
from collections import Counter
from unittest import mock

from pipeline.build import worldgrid
from pipeline.build.worldgrid import level_for
from pipeline.core.geodesic import GeodesicGrid


def square(lon0, lat0, size):
    return [[(lon0, lat0), (lon0 + size, lat0), (lon0 + size, lat0 + size), (lon0, lat0 + size), (lon0, lat0)]]


def country(iso3, rings, label):
    return {"iso3": iso3, "name": iso3, "rings": rings, "label": label}


WORLD = {"countries": [
    country("BIG", square(-20, 0, 40), [0, 20]),  # a 40° square continent
    country("TNY", square(60, -30, 0.3), [60.15, -29.85]),  # an island far smaller than a cell
    country("SEA", square(80, 40, 10), [85, 45]),  # across the map's back meridian (84°E)
]}


def dem():
    lat, lon, alt = [], [], []
    for i in range(-30, 61):
        for j in range(-180, 181):
            lat.append(i * 1.0)
            lon.append(j * 1.0)
            alt.append(5000 if -8 <= j <= 8 and 12 <= i <= 28 else 100)  # a plateau in the middle of BIG
    return {"lat": lat, "lon": lon, "alt": alt}


class Levels(unittest.TestCase):
    def test_bins(self):
        self.assertEqual(level_for(50, coastal=True), 1)
        self.assertEqual(level_for(50, coastal=False), 2)
        self.assertEqual(level_for(250, coastal=True), 2)  # coasts are low land next to water
        self.assertEqual(level_for(500, coastal=False), 3)
        self.assertEqual(level_for(900, coastal=False), 4)
        self.assertEqual(level_for(1500, coastal=False), 5)
        self.assertEqual(level_for(2500, coastal=False), 6)
        self.assertEqual(level_for(4500, coastal=False), 7)


class Geodesic(unittest.TestCase):
    def test_topology(self):
        for n in (1, 2, 5, 9):
            g = GeodesicGrid(n)
            self.assertEqual(g.size, 10 * n * n + 2)
            self.assertEqual(len(g.triangles), 20 * n * n)
            deg = Counter(len(nb) for nb in g.neighbours)
            self.assertEqual(deg[5], 12)
            if n > 1:
                self.assertEqual(deg[6], g.size - 12)

    def test_points_on_sphere_and_distinct(self):
        g = GeodesicGrid(6)
        for x, y, z in g.points:
            self.assertAlmostEqual(x * x + y * y + z * z, 1.0)
        self.assertEqual(len({tuple(round(v, 9) for v in p) for p in g.points}), g.size)


class Build(unittest.TestCase):
    def setUp(self):
        out = {}
        data = {"natural_earth_world": WORLD, "etopo_world": dem(), "etopo_world_fine": dem()}
        with mock.patch.object(worldgrid, "FREQUENCY", 24), mock.patch.object(worldgrid, "FINE_FREQUENCY", 36), \
                mock.patch.object(worldgrid, "load_interim", data.__getitem__), \
                mock.patch.object(worldgrid, "write_web", lambda name, d: out.__setitem__(name, d)):
            worldgrid.build()
        # the two levels and nothing else (the U.S. grid in world.json is not touched)
        self.assertEqual(list(out), ["worldgrid.json", "worldgrid-36.json"])
        self.fine = out["worldgrid-36.json"]
        self.out = out["worldgrid.json"]
        owner = []
        for run, k in self.out["country_runs"]:
            owner += [k] * run
        self.owner = owner

    def test_fine_level(self):
        size = 10 * 36 * 36 + 2
        self.assertEqual(self.fine["grid"], {"type": "icosahedral", "frequency": 36, "cells": size})
        self.assertEqual(len(self.fine["level"]), size)
        self.assertEqual(self.fine["sources"], ["natural_earth_world", "etopo_world_fine"])
        self.assertEqual(self.fine["countries"], self.out["countries"])

    def test_shape(self):
        size = 10 * 24 * 24 + 2
        self.assertEqual(self.out["grid"], {"type": "icosahedral", "frequency": 24, "cells": size})
        self.assertEqual(len(self.out["level"]), size)
        self.assertEqual(len(self.owner), size)
        self.assertEqual([lv["id"] for lv in self.out["levels"]], list(range(8)))
        g = GeodesicGrid(24)
        for i, x, y, z in self.out["check"]:
            self.assertAlmostEqual(g.points[i][0], x, places=5)
            self.assertAlmostEqual(g.points[i][2], z, places=5)

    def test_every_country_has_a_cell(self):
        codes = self.out["countries"]
        self.assertEqual(sorted(codes), ["BIG", "SEA", "TNY"])
        for k, iso in enumerate(codes):
            self.assertIn(k, self.owner, iso)

    def test_land_has_a_level_and_water_is_zero(self):
        for k, lv in zip(self.owner, self.out["level"]):
            self.assertEqual(k >= 0, lv != "0")

    def test_levels_follow_altitude(self):
        big = self.out["countries"].index("BIG")
        mine = [self.out["level"][i] for i, k in enumerate(self.owner) if k == big]
        self.assertIn("7", mine)  # the plateau
        self.assertIn("1", mine)  # low coast
        self.assertIn("2", mine)  # low interior
