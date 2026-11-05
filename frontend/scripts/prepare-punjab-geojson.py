"""Validate, trim and normalise the Punjab district boundaries.

The input is downloaded third-party data, so this treats it as untrusted:
it checks the structure, rejects anything whose coordinates fall outside a
generous Punjab bounding box, and rebuilds the output from scratch rather
than editing the source in place. Only `district` survives as a property —
dt_code, st_code and year are of no use to the map and are dropped.

Coordinates are rounded to 4 decimal places (~11 m at this latitude), which
is far finer than a district outline drawn a few hundred pixels wide needs,
and takes a useful bite out of the payload.

Usage: python -I prepare_punjab.py <input.geojson> <output.geojson> <centroids.json>
"""
import json
import os
import sys

# Punjab sits roughly within lon 73.8-77.0, lat 29.5-32.6. The box is padded
# so a legitimate border vertex cannot trip it, while data for the wrong
# state or a swapped lat/lon pair still would.
LON_MIN, LON_MAX = 73.0, 77.5
LAT_MIN, LAT_MAX = 29.0, 33.0

PRECISION = 4

src_path, out_path, cen_path = sys.argv[1], sys.argv[2], sys.argv[3]

with open(src_path, encoding="utf-8") as fh:
    raw = json.load(fh)

if not isinstance(raw, dict) or raw.get("type") != "FeatureCollection":
    sys.exit("not a FeatureCollection")

features = raw.get("features")
if not isinstance(features, list) or not features:
    sys.exit("no features")

problems = []
out_features = []
centroids = {}


def clean_ring(ring):
    """Round a ring and bounds-check every vertex."""
    out = []
    for pt in ring:
        if not (isinstance(pt, list) and len(pt) >= 2):
            raise ValueError("vertex is not a coordinate pair: %r" % (pt,))
        lon, lat = pt[0], pt[1]
        if not isinstance(lon, (int, float)) or not isinstance(lat, (int, float)):
            raise ValueError("non-numeric coordinate: %r" % (pt,))
        if not (LON_MIN <= lon <= LON_MAX and LAT_MIN <= lat <= LAT_MAX):
            raise ValueError("vertex outside Punjab: %.4f,%.4f" % (lon, lat))
        out.append([round(lon, PRECISION), round(lat, PRECISION)])
    if len(out) < 4:
        raise ValueError("ring has only %d vertices" % len(out))
    # GeoJSON wants a closed ring.
    if out[0] != out[-1]:
        out.append(list(out[0]))
    return out


def ring_area_centroid(ring):
    """Signed area and area-weighted centroid of one ring (shoelace)."""
    a = cx = cy = 0.0
    for i in range(len(ring) - 1):
        x0, y0 = ring[i]
        x1, y1 = ring[i + 1]
        cross = x0 * y1 - x1 * y0
        a += cross
        cx += (x0 + x1) * cross
        cy += (y0 + y1) * cross
    a *= 0.5
    if abs(a) < 1e-12:
        return 0.0, (ring[0][0], ring[0][1])
    return a, (cx / (6 * a), cy / (6 * a))


for feat in features:
    props = (feat or {}).get("properties") or {}
    name = props.get("district")
    geom = (feat or {}).get("geometry") or {}
    gtype = geom.get("type")
    coords = geom.get("coordinates")

    if not name or not isinstance(name, str):
        problems.append("feature with no district name, skipped")
        continue
    if gtype not in ("Polygon", "MultiPolygon"):
        problems.append("%s: unsupported geometry %r, skipped" % (name, gtype))
        continue

    try:
        if gtype == "Polygon":
            polys = [[clean_ring(r) for r in coords]]
        else:
            polys = [[clean_ring(r) for r in poly] for poly in coords]
    except ValueError as exc:
        problems.append("%s: %s -- DROPPED" % (name, exc))
        continue

    # Area-weighted centroid across every outer ring, so a district with an
    # exclave still gets a label point inside its main body.
    best_area, best_pt = 0.0, None
    for poly in polys:
        area, pt = ring_area_centroid(poly[0])
        if abs(area) > abs(best_area):
            best_area, best_pt = area, pt
    centroids[name] = [round(best_pt[1], PRECISION), round(best_pt[0], PRECISION)]  # lat, lng

    out_features.append({
        "type": "Feature",
        "properties": {"district": name},
        "geometry": {
            "type": gtype,
            "coordinates": polys[0] if gtype == "Polygon" else polys,
        },
    })

out = {"type": "FeatureCollection", "features": out_features}

with open(out_path, "w", encoding="utf-8") as fh:
    json.dump(out, fh, separators=(",", ":"))
with open(cen_path, "w", encoding="utf-8") as fh:
    json.dump(centroids, fh, indent=2, sort_keys=True)

print("in  : %s (%d bytes, %d features)"
      % (os.path.basename(src_path), os.path.getsize(src_path), len(features)))
print("out : %s (%d bytes, %d features)"
      % (os.path.basename(out_path), os.path.getsize(out_path), len(out_features)))
print()
if problems:
    print("PROBLEMS:")
    for p in problems:
        print("   " + p)
else:
    print("every feature validated and kept")
print()
print("centroids (lat, lng):")
for k in sorted(centroids):
    print("   %-30s %9.4f, %9.4f" % (k, centroids[k][0], centroids[k][1]))
