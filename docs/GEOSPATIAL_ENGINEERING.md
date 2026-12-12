# Geospatial engineering

Phase 2 local verification on 13 December 2026. The baseline was `main` at `c2c21944c4d62c0d5441cbf9fd2a7658be55731d` with the previously reviewed working-tree changes. PostgreSQL 18.6, PostGIS 3.6.2, Prisma 5.22.0, and Node 24.15.0 were used locally.

## From angular distance to metres

The original schema enabled PostGIS, but the SOS and nearby-user radius queries used native PostgreSQL `point` and its Euclidean `<->` operator. Dividing the requested metre radius by 111,000 gave a distance threshold in degrees. The east–west ground distance of one degree of longitude shrinks roughly with the cosine of latitude. Longitude also wraps at the antimeridian. The [earlier synthetic review](../REVIEW.md) showed a point 9,932.4 m from a 60° origin that the nominal 10 km filter excluded.

The [new migration](../server/prisma/migrations/20261213000100_add_location_geography/migration.sql) adds `location_geography geography(Point, 4326)` to `sos_requests` and `users`. SRID 4326 identifies WGS84 longitude and latitude, and the point constructor takes longitude first. The geography type applies geographic distance semantics in metres. A PostGIS `geometry` in SRID 4326 would still use planar degree coordinates for this distance calculation. Existing disaster area polygons and route-provider results are outside the migration.

The database checks the legacy coordinates before backfill and keeps the bounds constraints afterward. Triggers synchronize the companion geography columns on insert and on writes to the location fields. SOS geography is required and optional user location stays nullable. Both geography columns have GiST indexes. The original points remain the write contract and source of the existing API coordinate fields.

## API behaviour

| Endpoint | Spatial contract |
| --- | --- |
| [`GET /api/sos`](../server/routes/sos.js) | Centre is optional. Supply both `latitude` and `longitude` for filtering. Radius defaults to 10,000 m. With a centre, results include `distanceMeters`. Default order remains urgency and creation time, with a stable ID tie-breaker. `sort=distance` requires a centre and sorts by spheroidal distance first. Pagination and status filters remain available. |
| [`GET /api/user/nearby`](../server/routes/user.js) | A verified operator role and centre are required. Radius defaults to 5,000 m. Optional roles must match defined enum values and are bound as SQL parameters. Nearest-first results retain rounded `distance` in metres and add fractional `distanceMeters`. |
| [Admin responder routes](../server/routes/admin.js) | Volunteer listing now returns metre distances. The 10,000 m responder candidate search uses the SOS geography and returns exact distances. Socket delivery is disabled on that route because legacy room membership does not authenticate recipient identity. The response explicitly reports zero notifications. |

Coordinates accept latitude −90 to 90 and longitude −180 to 180. Explicit radius values accept 0 to 1,000,000 metres. Zero matches a coincident point. Both the list and count use the same radius condition. The query creates the centre with `ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography` and uses bound SQL values. `ST_DWithin` and `ST_Distance` use their default spheroidal geography semantics. Exact distance sorting follows candidate filtering. [PostGIS ST_DWithin](https://postgis.net/docs/ST_DWithin.html) · [PostGIS ST_Distance](https://postgis.net/docs/ST_Distance.html)

## Reproduce the correctness checks

From the repository root, use a fresh disposable loopback database called `raahat_geospatial` with PostGIS available. The following example uses PostgreSQL 18 and an already-started local instance on port 55439. See the [original review](../REVIEW.md) for starting an isolated Windows cluster.

```powershell
$pg = 'C:\Program Files\PostgreSQL\18\bin'
& "$pg\createdb.exe" -h 127.0.0.1 -p 55439 -U raahat_review raahat_geospatial
$local = @('-X','-h','127.0.0.1','-p','55439','-U','raahat_review','-d','raahat_geospatial','-v','ON_ERROR_STOP=1')
& "$pg\psql.exe" @local -f server/prisma/migrations/20250823200415_init/migration.sql
& "$pg\psql.exe" @local -f server/tests/fixtures/geospatial-legacy.sql
& "$pg\psql.exe" @local -f server/prisma/migrations/20261213000100_add_location_geography/migration.sql
$env:DATABASE_URL = 'postgresql://raahat_review@127.0.0.1:55439/raahat_geospatial'
$env:JWT_SECRET = 'synthetic-geospatial-test'
npm.cmd --prefix server ci
npm.cmd --prefix server run prisma:generate
node server/tests/geospatial.cjs
& "$pg\psql.exe" @local -f benchmarks/geospatial/phase2-plans.sql
```

The [geospatial suite](../server/tests/geospatial.cjs) used an independent Python [GeographicLib](https://geographiclib.sourceforge.io/html/python/) fixture oracle. The saved fixture distances can be regenerated with `python server/tests/fixtures/generate_wgs84_distances.py` in a Python environment containing `geographiclib==2.1`. The Node test uses the checked-in fixtures and does not require Python.

| Geographic case | Local result |
| --- | --- |
| Equator, 28.6°, 60°, near the north pole, antimeridian | Each returned the two inside points and excluded the outside point. The 10 km boundary fixtures were at 9,999 m and 10,001 m. |
| Zero radius | Returned the coincident point and excluded a point 1 m away. |
| 1,000,000 m radius | Returned the near and 999,999 m points and excluded the 1,000,001 m point. |

Returned distances were within 1 cm of the reference fixture values. The suite also passed migration backfill and axis-order checks, both indexes' definitions, nullable locations, invalid input, responder-role access, candidate discovery, and default priority pagination. `prisma migrate deploy` applied both migrations in a second fresh disposable database, and the prior SOS regression suite passed against the migrated schema. A separate invalid legacy fixture aborted the migration at coordinate validation and left zero geography columns committed.

## Query plan evidence

The [plan script](../benchmarks/geospatial/phase2-plans.sql) adds 50,000 synthetic SOS rows and 10,000 responder rows, with deterministic regional and clustered distributions. It runs at 28.6° N, 77.2° E with a 10,000 m radius. It rolls back its inserts and temporary index removal. Use the full `EXPLAIN (ANALYZE, BUFFERS)` output to inspect candidate scan, exact filter, heap buffers, and final sort.

| Query | Candidate scan | Rows inside radius | Shared buffer hits / reads | Planning / execution |
| --- | --- | ---: | ---: | ---: |
| Native SOS count | Sequential scan | 208 | 0 / 962 | 7.567 / 67.479 ms |
| Geography SOS count | SOS geography GiST bitmap scan | 230 | 33 / 149 | 17.801 / 68.231 ms |
| Geography SOS list | SOS geography GiST bitmap scan, then distance sort | 230, returned 10 | 6 / 118 | 15.050 / 11.296 ms |
| Geography responders | User geography GiST bitmap scan, then distance sort | 72, returned 50 | 1 / 31 | 2.588 / 4.577 ms |
| Geography SOS count with index absent | Sequential scan | 230 | 0 / 962 | 3.190 / 265.871 ms |

The SOS index yielded 350 candidates and the geographic predicate accepted 230. Its heap scan rechecked and removed 120 candidates. Geographic results stayed at 230 when the geography index was removed. The native predicate returned a different set size because its units and distance model differ. These are single plan captures in execution order, with uncontrolled cache state. They establish index use and heap work on this fixture. They are insufficient to claim a production speedup.

The prior SOS regression suite also made 30 loopback calls to the geography-backed route, including test JWT signing and response parsing. On its separate 6,002-row fixture it returned 39 matches, with a 13.66 ms median and 18.11 ms p95. The historical December 11 sample used an earlier implementation and different load conditions. The results do not establish a before-and-after speedup.

## Rollout limits

The migration is one transaction with a five-second lock acquisition timeout, suitable for the disposable rehearsal. It validates existing coordinates and builds indexes synchronously. A larger or active staging database needs a row-count and lock rehearsal to choose whether to split synchronization, batched backfill and concurrent index creation. Invalid legacy rows need correction before cutover. Retain the old points for write compatibility. A rollback that removes the geography read path should disable affected radius searches until the geography query is restored.

Hosted extension permissions, data sizes, and production rollout remain unverified. The public frontend is a separate simulation. Authenticated socket delivery, the complete performance matrix, and browser/CI acceptance are later work.
