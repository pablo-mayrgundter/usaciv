"""countries.json builder: cutting rings at the back meridian of the U.S.-centred world map."""

import unittest

from pipeline.build.countries import LON0, cut_lon, cut_ring


def area(r):
    return 0.5 * abs(sum(r[i - 1][0] * r[i][1] - r[i][0] * r[i - 1][1] for i in range(len(r))))


class CutRing(unittest.TestCase):
    def test_ring_away_from_seam_is_kept_whole(self):
        sq = [(-100, 30), (-90, 30), (-90, 40), (-100, 40), (-100, 30)]
        out = cut_ring(sq)
        self.assertEqual(len(out), 1)
        self.assertAlmostEqual(area(out[0]), 100.0)

    def test_ring_across_back_meridian_is_split_in_two(self):
        seam = LON0 + 180  # 84°E
        sq = [(seam - 4, 10), (seam + 6, 10), (seam + 6, 20), (seam - 4, 20), (seam - 4, 10)]
        out = cut_ring(sq)
        self.assertEqual(len(out), 2)
        self.assertAlmostEqual(sum(area(r) for r in out), 100.0)
        for r in out:  # every vertex inside the map's longitude window
            for lon, _ in r:
                self.assertGreaterEqual(lon, LON0 - 180 - 1e-9)
                self.assertLessEqual(lon, LON0 + 180 + 1e-9)
        rights = [r for r in out if max(p[0] for p in r) > 0]
        self.assertAlmostEqual(area(rights[0]), 40.0)  # the 4° west of the seam stay on the right edge

    def test_ring_across_antimeridian_is_not_split(self):
        # 180° is just a meridian in the middle of the Pacific on this map: a ring across it stays whole.
        sq = [(175, -20), (-175, -20), (-175, -10), (175, -10), (175, -20)]
        out = cut_ring(sq)
        self.assertEqual(len(out), 1)
        self.assertAlmostEqual(area(out[0]), 100.0)

    def test_cut_lon_window(self):
        self.assertAlmostEqual(cut_lon(-96), -96)
        self.assertAlmostEqual(cut_lon(100), -260)
        self.assertAlmostEqual(cut_lon(80), 80)


if __name__ == "__main__":
    unittest.main()
