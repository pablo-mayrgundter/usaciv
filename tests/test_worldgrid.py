"""worldgrid.json builder: the coarse world hex grid, its countries and altitude levels (roadmap geo-t100, #67)."""

import unittest
from unittest import mock

from pipeline.build import worldgrid
from pipeline.build.worldgrid import level_for
from pipeline.core.geo import EqualEarth
from pipeline.core.hexgrid import HexGrid


def square(lon0, lat0, size):
    return [[(lon0, lat0), (lon0 + size, lat0), (lon0 + size, lat0 + size), (lon0, lat0 + size), (lon0, lat0)]]


def country(iso3, rings, label):
    return {"iso3": iso3, "name": iso3, "rings": rings, "label": label}


WORLD = {"countries": [
    country("BIG", square(-20, 0, 40), [0, 20]),  # a 40° square continent
    country("TNY", square(60, -30, 0.3), [60.15, -29.85]),  # an island far smaller than a hex
    country("SEA", square(80, 40, 10), [85, 45]),  # across the back meridian (84°E)
]}


def dem():
    lat, lon, alt = [], [], []
    for i in range(-30, 61):
        for j in range(-180, 181):
            lat.append(i * 1.0)
            lon.append(j * 1.0)
            # a 5,000 m plateau in the middle of BIG, 100 m elsewhere
            alt.append(5000 if -8 <= j <= 8 and 12 <= i <= 28 else 100)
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


class EqualEarthParity(unittest.TestCase):
    def test_matches_the_browser(self):  # web/js/geo/projection.js mapToEeKm(equalEarth(2.35, 48.86))
        x, y = EqualEarth(-96)(2.35, 48.86)
        self.assertAlmostEqual(x, 7843.2911, places=3)
        self.assertAlmostEqual(y, -5883.0882, places=3)


class Build(unittest.TestCase):
    def setUp(self):
        out = {}
        data = {"natural_earth_world": WORLD, "etopo_world": dem()}
        with mock.patch.object(worldgrid, "load_interim", data.__getitem__), \
                mock.patch.object(worldgrid, "write_web", lambda name, d: out.__setitem__(name, d)):
            worldgrid.build()
        self.assertEqual(list(out), ["worldgrid.json"])  # nothing else (the U.S. grid in world.json) is touched
        self.out = out["worldgrid.json"]
        self.grid = HexGrid(**self.out["grid"])
        owner = []
        for run, k in self.out["country_runs"]:
            owner += [k] * run
        self.owner = owner

    def test_shape(self):
        self.assertEqual(len(self.out["level"]), self.grid.size)
        self.assertEqual(len(self.owner), self.grid.size)
        self.assertEqual([lv["id"] for lv in self.out["levels"]], list(range(8)))

    def test_every_country_has_a_hex(self):
        codes = self.out["countries"]
        self.assertEqual(sorted(codes), ["BIG", "SEA", "TNY"])
        for k, iso in enumerate(codes):
            self.assertIn(k, self.owner, iso)

    def test_land_has_a_level_and_water_is_zero(self):
        for k, lv in zip(self.owner, self.out["level"]):
            self.assertEqual(k >= 0, lv != "0")

    def test_levels_follow_altitude(self):
        levels = self.out["level"]
        big = self.out["countries"].index("BIG")
        mine = [levels[i] for i, k in enumerate(self.owner) if k == big]
        self.assertIn("7", mine)  # the plateau
        self.assertIn("1", mine)  # low coast
        self.assertIn("2", mine)  # low interior
