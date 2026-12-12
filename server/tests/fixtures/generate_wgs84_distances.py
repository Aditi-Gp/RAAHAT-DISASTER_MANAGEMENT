"""Generate synthetic distance fixtures with GeographicLib 2.1."""

import json
from pathlib import Path

from geographiclib.geodesic import Geodesic


def fixture(name, lat, lon, bearing, radius, distances):
    points = []
    for distance in distances:
        if distance == 0:
            points.append({"lat": lat, "lon": lon, "meters": distance})
            continue
        destination = Geodesic.WGS84.Direct(lat, lon, bearing, distance)
        target_lat = destination["lat2"]
        target_lon = destination["lon2"]
        measured = Geodesic.WGS84.Inverse(lat, lon, target_lat, target_lon)["s12"]
        points.append({"lat": target_lat, "lon": target_lon, "meters": measured})
    return {"name": name, "lat": lat, "lon": lon, "radius": radius, "points": points}


cases = [
    fixture("equator", 0, 12, 90, 10_000, [1, 9_999, 10_001]),
    fixture("28.6 degrees latitude", 28.6, 77.2, 90, 10_000, [1, 9_999, 10_001]),
    fixture("60 degrees latitude", 60, -40, 90, 10_000, [1, 9_999, 10_001]),
    fixture("near the north pole", 89.95, 42, 0, 10_000, [1, 9_999, 10_001]),
    fixture("antimeridian", 16, 179.999, 90, 10_000, [1, 9_999, 10_001]),
    fixture("zero radius", -12, -30, 45, 0, [0, 1]),
    fixture("maximum radius", -33, 151, 42, 1_000_000, [1, 999_999, 1_000_001]),
]
Path(__file__).with_name("wgs84-distances.json").write_text(
    json.dumps({"oracle": "GeographicLib 2.1 WGS84 direct and inverse", "cases": cases}, indent=2) + "\n",
    encoding="utf-8",
)
