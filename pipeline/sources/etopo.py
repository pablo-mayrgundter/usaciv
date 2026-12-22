import csv

from ..core.source import Source, SourceInfo

# ETOPO1 (1 arc-minute) via NOAA ERDDAP, sampled every 5th point (~9 km). The window covers the
# whole map rectangle (lower 48 plus the margin into Canada, Mexico and the oceans).
STRIDE = 5
LAT, LON = (22, 56), (-131, -60)
URL = (
    "https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo180.csv"
    f"?altitude%5B({LAT[0]}):{STRIDE}:({LAT[1]})%5D%5B({LON[0]}):{STRIDE}:({LON[1]})%5D"
)
FILE = f"etopo_lat{LAT[0]}_{LAT[1]}_lon{LON[0]}_{LON[1]}_stride{STRIDE}.csv"


class Etopo(Source):
    info = SourceInfo(
        id="etopo",
        title="ETOPO1 global relief model",
        publisher="NOAA National Centers for Environmental Information (via ERDDAP)",
        homepage="https://www.ncei.noaa.gov/products/etopo-global-relief-model",
        license="Public domain (U.S. Government work)",
        description="Land elevation and ocean depth, sampled every ~9 km. Each hex's relief (flat, hills, mountains, "
        "peaks) comes from the mean and roughness (standard deviation) of the land samples inside it.",
        used_for=["Relief (hills, mountains)", "Hill-shading", "Ocean depth"],
    )

    def fetch(self, force=False):
        self.download(URL, FILE, force=force)

    def process(self):
        lat, lon, alt = [], [], []
        with open(self.raw_dir / FILE, newline="") as f:
            rows = csv.reader(f)
            next(rows), next(rows)  # header + units
            for la, lo, al in rows:
                if al == "NaN":
                    continue
                lat.append(round(float(la), 4))
                lon.append(round(float(lo), 4))
                alt.append(int(float(al)))
        return {
            "vintage": "ETOPO1, 1 arc-minute, sampled every ~9 km",
            "_files": [FILE],
            "lat": lat,
            "lon": lon,
            "alt": alt,
        }


# The whole world for the coarse world hex grid (roadmap geo-t100, #67): every 20th point (1/3°, ~37 km), from
# 60°S (Antarctica is not on the map) to the pole. Only samples at or above -100 m are kept: the world grid takes
# land and water from Natural Earth and needs ETOPO only for land altitude.
WORLD_STRIDE = 20
WORLD_LAT, WORLD_LON = (-60, 90), (-180, 180)
WORLD_URL = (
    "https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo180.csv"
    f"?altitude%5B({WORLD_LAT[0]}):{WORLD_STRIDE}:({WORLD_LAT[1]})%5D%5B({WORLD_LON[0]}):{WORLD_STRIDE}:({WORLD_LON[1]})%5D"
)
WORLD_FILE = f"etopo_world_stride{WORLD_STRIDE}.csv"
WORLD_MIN_ALT_M = -100


class EtopoWorld(Source):
    info = SourceInfo(
        id="etopo_world",
        title="ETOPO1 global relief model (world, coarse)",
        publisher="NOAA National Centers for Environmental Information (via ERDDAP)",
        homepage="https://www.ncei.noaa.gov/products/etopo-global-relief-model",
        license="Public domain (U.S. Government work)",
        description="Land elevation for the whole world, sampled every 1/3° (~37 km at the equator). Each world hex's "
        "altitude level (0 water … 7 highest mountains) comes from the mean of the samples inside it.",
        used_for=["World map altitude levels (terraces)"],
    )

    def fetch(self, force=False):
        self.download(WORLD_URL, WORLD_FILE, force=force)

    def process(self):
        lat, lon, alt = [], [], []
        with open(self.raw_dir / WORLD_FILE, newline="") as f:
            rows = csv.reader(f)
            next(rows), next(rows)  # header + units
            for la, lo, al in rows:
                if al == "NaN" or float(al) < WORLD_MIN_ALT_M:
                    continue
                lat.append(round(float(la), 3))
                lon.append(round(float(lo), 3))
                alt.append(int(float(al)))
        return {
            "vintage": f"ETOPO1, 1 arc-minute, every {WORLD_STRIDE}th point (1/3°), samples ≥ {WORLD_MIN_ALT_M} m",
            "_files": [WORLD_FILE],
            "lat": lat,
            "lon": lon,
            "alt": alt,
        }


# The world at twice that density (every 10th point, 1/6°, ~18 km) for the fine world grid (frequency 180, cells
# ~40 km across, globe-t100 progressive detail): a handful of samples per cell instead of about one.
FINE_STRIDE = 10
FINE_URL = (
    "https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo180.csv"
    f"?altitude%5B({WORLD_LAT[0]}):{FINE_STRIDE}:({WORLD_LAT[1]})%5D%5B({WORLD_LON[0]}):{FINE_STRIDE}:({WORLD_LON[1]})%5D"
)
FINE_FILE = f"etopo_world_stride{FINE_STRIDE}.csv"


class EtopoWorldFine(EtopoWorld):
    info = SourceInfo(
        id="etopo_world_fine",
        title="ETOPO1 global relief model (world, fine)",
        publisher="NOAA National Centers for Environmental Information (via ERDDAP)",
        homepage="https://www.ncei.noaa.gov/products/etopo-global-relief-model",
        license="Public domain (U.S. Government work)",
        description="Land elevation for the whole world, sampled every 1/6° (~18 km at the equator), for the fine "
        "world hex grid that shows as you zoom in on any country.",
        used_for=["World map altitude levels, zoomed in (fine terraces)"],
    )

    def fetch(self, force=False):
        self.download(FINE_URL, FINE_FILE, force=force)

    def process(self):
        lat, lon, alt = [], [], []
        with open(self.raw_dir / FINE_FILE, newline="") as f:
            rows = csv.reader(f)
            next(rows), next(rows)
            for la, lo, al in rows:
                if al == "NaN" or float(al) < WORLD_MIN_ALT_M:
                    continue
                lat.append(round(float(la), 3))
                lon.append(round(float(lo), 3))
                alt.append(int(float(al)))
        return {
            "vintage": f"ETOPO1, 1 arc-minute, every {FINE_STRIDE}th point (1/6°), samples ≥ {WORLD_MIN_ALT_M} m",
            "_files": [FINE_FILE],
            "lat": lat,
            "lon": lon,
            "alt": alt,
        }
