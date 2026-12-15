"""Build assets/cities.json from Natural Earth ne_10m_populated_places.geojson."""
import json
import sys

features = json.load(sys.stdin)["features"]
cities = []
for feature in features:
    p = feature["properties"]
    lon, lat = feature["geometry"]["coordinates"]
    cities.append([p["SCALERANK"], p["NAME_ZH"] or p["NAME"], p["NAMEASCII"] or p["NAME"],
                   round(lat, 5), round(lon, 5)])
for city in cities:
    assert -90 <= city[3] <= 90 and -180 <= city[4] <= 180
print(json.dumps(sorted(cities), ensure_ascii=False, separators=(",", ":")))
