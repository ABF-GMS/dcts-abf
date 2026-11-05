# District boundaries

`punjab-districts.geojson` draws the shaded districts on the Monitoring heat
map. Google Maps supplies the basemap underneath but has no Indian district
boundaries of its own, so the polygons have to come from here — they are
handed to `map.data.addGeoJson()` and shaded by `map.data.setStyle()`.

## What is in the file

22 features. One property each, `district`, and nothing else. Coordinates are
WGS 84 longitude/latitude rounded to 4 decimal places (~11 m), which is far
finer than an outline a few hundred pixels wide can show.

## Provenance

Derived from `geojson/states/punjab.geojson` in
[udit-001/india-maps-data](https://github.com/udit-001/india-maps-data),
downloaded 2026-11-05. Its own properties record the vintage as Census 2011
with a 2014 update, which is why Pathankot and Fazilka are present.

**That repository states no licence.** Its README says the data was "curated
from publicly available sources on the internet for personal usage". For a
state drug-control system that provenance is thinner than it should be, and
it is the reason the fallback below exists. If legal review objects, switch.

## Known gap: Malerkotla

Punjab has 23 districts. **Malerkotla**, carved out of Sangrur in May 2021, is
newer than this data and has no polygon here. The heat map handles it
explicitly rather than silently dropping it — see `MISSING_POLYGON` in
`frontend/lib/districts.ts`, which places it as a marker at the town's
coordinates inside the Sangrur outline and gives it its own callout card.

Any other district the API returns that has no matching polygon logs a
console warning in development, so a future reorganisation surfaces as a
visible complaint rather than a blank shape.

## Name matching

District names are matched case- and punctuation-insensitively, with an alias
table in `frontend/lib/districts.ts` covering the forms that differ between
this file and the registry — `Ferozepur`/`Firozpur`, `Sri Muktsar
Sahib`/`Muktsar`, `S.A.S. Nagar`/`Mohali`, `Shahid Bhagat Singh
Nagar`/`Nawanshahr`, `Rupnagar`/`Ropar`.

## Licensed fallback

`frontend/scripts/prepare-punjab-geojson.py` regenerates this file. It
validates its input — structure, numeric coordinates, every vertex inside a
Punjab bounding box — drops anything that fails, and rebuilds the output from
scratch rather than editing the source.

To rebuild from an MIT-licensed source instead, take `Districts/Census_2011`
from [datameet/maps](https://github.com/datameet/maps) (MIT, DataMeet India
community). It is a 10 MB shapefile rather than GeoJSON, so it needs
converting first — `pyshp` will do it without GDAL — and it is Census 2011
with no later update, so it carries **20** districts: Pathankot, Fazilka and
Malerkotla would all need the marker treatment, and the names are the older
forms throughout. Cleaner licence, older data; that is the trade.
