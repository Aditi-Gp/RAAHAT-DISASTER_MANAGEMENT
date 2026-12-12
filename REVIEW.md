# Raahat backend review

Reviewed 11 December 2026 on `main` at [c2c21944](https://github.com/Aditi-Gp/RAAHAT-DISASTER_MANAGEMENT/commit/c2c21944c4d62c0d5441cbf9fd2a7658be55731d). Findings refer to that baseline unless marked as local fixes. The checkout contains uncommitted fixes.

## Prioritised findings

| Priority | Source evidence | Public observation | Local change and verification | Remaining owner action |
| --- | --- | --- | --- | --- |
| P0 Credential history | `server/.env` was tracked. Both the committed file and local copy were inspected by field category without printing or testing credentials. | The GitHub repository is public. | Removed the file from the Git index, preserved the original local file and added [a sanitized template](server/.env.example). | Rotate or revoke affected credentials, invalidate tokens where applicable, update deployment secrets and review Git history, forks and provider activity. The affected service list was shared privately in chat. |
| P0 Misleading emergency claims | [Landing page](frontend/raahat_reimagined.tsx) used hard-coded scenarios, counts and arrival times. The SOS submit handler only set React state. Project materials supplied no authority for government affiliation, continuous operations, sector counts or response commitments. | Observed national command and availability wording, 14 operational sectors, an NDRF affiliation caption, dispatch times, a simulation toggle and an SOS form asking for landmark and phone. The public form was left unsubmitted. | Removed authority and operational claims, added the required notice, identified scenario metrics and estimates, and replaced contact and location inputs with sample-only SOS. | Deploy the local fix and verify the hosted build. |
| P1 Spatial semantics | [Schema](server/prisma/schema.prisma), [initial migration](server/prisma/migrations/20250823200415_init/migration.sql), [SOS route](server/routes/sos.js) and [location route](server/routes/user.js). | The public map used fixed example locations. The demo offers no evidence about an API or database deployment. | Documented the degree-based radius, fixed zero-coordinate checks and parameter handling, retained the prototype's approximate filter with explicit limits. | Confirm whether an API is deployed and inspect its migration history. Use a geographic distance predicate and matching index if accurate kilometre boundaries become a requirement. |
| P1 SOS workflow | `POST /api/sos` writes one row per call. The main assignment endpoint previously updated by ID alone. The alternate legacy admin assignment endpoint calls a Prisma model delegate absent from the schema. | The public SOS dialog is separate from the prototype API. | Validated SOS strings and paired coordinates, and made the main endpoint's initial assignment conditional on the row still being open. | Decide idempotency semantics before adding retries. Retire or repair the alternate admin endpoint before using it. |
| P1 Prototype responder notifications | [Admin routes](server/routes/admin.js) use geometry `ST_Distance` on SRID 4326 while labelling the value metres. The separate notification query calls `ST_Distance` on native points. [Socket.IO setup](server/index.js) does not authenticate room membership and the SOS creation route broadcasts to all sockets. | The public demo has no evidence of an emergency-service connection. | Documented this as a partial prototype. Local workflow tests substitute the notification transport. | Authenticate subscriptions and scope event payloads before using personal data. Correct the legacy admin distance and notification paths before enabling them. |
| P1 Database latency | Git history and the available project materials contain no comparable before/after dataset or timings. The point operator class supports distance ordering and containment. The current query filters a distance inequality and sorts by urgency and time. | The public demo cannot validate API latency. | Removed the historical speed claim from suggested résumé wording. Added a synthetic review benchmark. | Preserve any historical measurement artifacts if they exist. |
| P2 Frontend timing and browsers | Relevant code includes [legacy registration validation](client/src/pages/RegisterPage.tsx), [the auth store](client/src/store/authStore.ts) and [the demo UI](frontend/raahat_reimagined.tsx). There is no recorded browser, interaction, dataset, start/end boundary or repeated timing series for the historical claim. | The rendered public demo was inspected in one browser. | No sub-200 ms or cross-browser optimisation claim. Responsive layout is supported by source history. | Produce browser traces and an explicit browser matrix before claiming a measured latency or cross-browser result. |
| P2 Generated dependencies and deployment | Baseline tracked 32,504 root `node_modules` paths. Root scripts build `frontend/`. `startup.txt` documents the earlier S3 upload. The public domain renders the React demo. | The GitHub About link referenced Vercel, while the historical README linked an HTTP S3 website. | Removed root dependencies from the index, retained both frontends and all existing manifests/lockfiles, and made the demo lockfile eligible for version control. | Confirm which project and commit the host builds. |
| P2 Product claims and docs | [README](README.md) and [system status](SYSTEM_STATUS.md) describe the demo, the prototype, configuration and feature evidence. | The canonical demo loaded. Playback of the historic video could not be verified. | Documented AI classifier fallback, incomplete forecasting/routing, assignment and alert boundaries, and shelter data limits. | Confirm the video and deployment metadata. |

## Spatial implementation and accuracy

`PUT /api/user/location` writes `users.location = point(longitude, latitude)`. `POST /api/sos` reads `location[0]` as longitude and `location[1]` as latitude, then writes those in the same order to `sos_requests.location`. Both columns are native PostgreSQL `point`. The checked-in migration is `20250823200415_init`. It enables PostGIS and creates `sos_requests_location_idx` on `sos_requests.location` using GiST. It does not index `users.location`.

`GET /api/sos` applies `s.location <-> point(longitude, latitude) <= radius / 111000`. Input is in metres, the threshold and Euclidean distance are in degrees, and the default threshold is about 0.09009°. The nearby-volunteer query in `routes/user.js` also uses native `<->` and the 111,000 divisor. The SOS list calls zero PostGIS-specific functions. The separate admin routes reference `ST_Distance`, `ST_SetSRID` and `ST_MakePoint`. Their unit and native point issues are listed above.

A degree of latitude is roughly 111 km. A degree of longitude represents approximately 111 km × cos(latitude), so the degree-based circle physically contracts east–west. Longitude wraparound is also untreated. An approximate radius of 10 km therefore reaches about 5 km due east at 60° latitude. The active predicate is a circle in coordinate degrees. A box would admit its corners by itself. For example, a point offset by 0.08° on both axes falls within per-axis thresholds of 0.09009°, but its planar distance is about 0.11314° and the actual predicate excludes it. [PostgreSQL geometric operators](https://www.postgresql.org/docs/current/functions-geometry.html) · [PostgreSQL GiST operator classes](https://www.postgresql.org/docs/current/gist.html)

## Reproduce the local SOS checks and benchmarks

Run from the repository root. Use a newly created, disposable PostgreSQL database named `raahat_review` with PostGIS installed and an account allowed to create the extension. Substitute a local password if required by the instance. The example database URL assumes the isolated review instance on port 55439.

To start a dedicated instance with the same loopback setup on Windows:

```powershell
$pg = 'C:\Program Files\PostgreSQL\18\bin'
$reviewCluster = New-Item -ItemType Directory -Path tmp/raahat-review-reproduction
& "$pg\initdb.exe" -D "$($reviewCluster.FullName)/data" -U raahat_review -A trust --no-locale -E UTF8
& "$pg\pg_ctl.exe" -D "$($reviewCluster.FullName)/data" -l "$($reviewCluster.FullName)/postgres.log" -o "-p 55439 -h 127.0.0.1" -w start
```

Run the following commands against that instance. Stop the disposable instance afterward with `& "$pg\pg_ctl.exe" -D "$($reviewCluster.FullName)/data" -m fast -w stop`.

```powershell
$pg = 'C:\Program Files\PostgreSQL\18\bin'
& "$pg\createdb.exe" -h 127.0.0.1 -p 55439 -U raahat_review raahat_review
$env:DATABASE_URL = 'postgresql://raahat_review@127.0.0.1:55439/raahat_review'
$env:JWT_SECRET = 'synthetic-review-only'
npm.cmd --prefix server ci
npm.cmd --prefix server run prisma:generate
npm.cmd --prefix server run prisma:deploy
node server/tests/sos-review.cjs
```

The test uses the actual route handlers, auth middleware and Prisma on loopback. It substitutes the classifier and Socket.IO transport and uses synthetic accounts and coordinates. It requires an empty database each run. For timing it adds 6,000 deterministic SOS rows, with 600 clustered near Delhi and 5,400 spread across an India-sized coordinate range, plus the two flow fixtures. The query uses a 10,000 m input radius at 28.6139° N, 77.2090° E, default limit 10, and both the paginated list and count. The API sample measures elapsed time from test JWT signing through the loopback HTTP request, API auth, both database queries and final JSON parsing after five warm-up requests. Database measurements use the equivalent list and count SQL independently with `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`. The harness prints 30 measurements per timing boundary summarized as median and nearest-rank p95, plus a representative JSON plan for each SQL query. The study makes no before/after claim.

## Contribution evidence

- [Initial deployment commit](https://github.com/Aditi-Gp/RAAHAT-DISASTER_MANAGEMENT/commit/152f1a2f) is the first Git evidence for the SOS SQL, GiST migration, legacy registration checks and persisted Zustand auth store. It is a bulk commit under the aditi-gp identity. It establishes who committed the integration. Individual implementation and any teammate split for those files require owner confirmation.
- [Frontend integration](https://github.com/Aditi-Gp/RAAHAT-DISASTER_MANAGEMENT/commit/5214b6ea) and [responsive layout update](https://github.com/Aditi-Gp/RAAHAT-DISASTER_MANAGEMENT/commit/c2c21944c4d62c0d5441cbf9fd2a7658be55731d) are focused commits under Aditi-Gp. No contribution was assigned from repository ownership alone.


## Observed verification results

### Frontend verification

The demo's clean install and Vite production build passed on Node 24.15.0. Vite reported a minified JS chunk of approximately 831 kB and a size warning. The local in-app browser preview timed out. A Vite-bundled component test passed using mocked React state and a fetch stub that throws on attempted network access. It verified the notice beside the primary SOS action, the sample-only form, default form submission prevention, the simulated confirmation, and a fresh state on reopen. The deployed page was inspected in one in-app browser. Cross-browser timing and historical video playback remain unverified.

The older client initially failed its build on duplicate imports with conflicting directory casing in `client/src/App.tsx`. The build passed after removing the duplicate imports. Its install was already present. It reported bundle-size and outdated Browserslist-data warnings.

```powershell
npm.cmd --prefix frontend ci --no-audit --no-fund
npm.cmd --prefix frontend run build
node frontend/tests/sos-demo.cjs
npm.cmd --prefix client run build
```

### SOS route and concurrency checks

Passed against the real local PostgreSQL database with a mocked classifier and event emitter. The checks covered missing and invalid coordinates, a valid latitude of zero, longitude-first storage, invalid SOS text, nearby and empty lists, and a mocked classifier failure returning HTTP 500 without creating a row or emitting an event. The two concurrent assignment requests returned HTTP 200 and 409, and the stored assignee matched the winning request.

A repeated SOS POST produced two distinct rows and two mocked events. Existing POST semantics permit duplicate submissions. The reviewed first-assignment fix applies to `PUT /api/sos/:id/assign`.

### Synthetic distance checks

For a 10 km input radius, PostGIS geography provided a reference ground distance. Only the native point predicate decided what the application search included.

| Origin latitude | Longitude offset | Latitude offset | Ground distance | Included by the SOS filter |
| --- | --- | --- | ---: | --- |
| 0° | 0.089° | 0° | 9,907.4 m | Yes |
| 0° | 0.091° | 0° | 10,130.1 m | No |
| 0° | 0.08° | 0.08° | 12,552.3 m | No |
| 60° | 0.178° | 0° | 9,932.4 m | No |
| 60° | 0.181° | 0° | 10,099.8 m | No |
| 60° | 0.089° | 0° | 4,966.2 m | Yes |

### Fresh local benchmark

11 December 2026, baseline `c2c21944` plus local review changes. Windows 10.0.26200 x64, Node 24.15.0, Prisma 5.22.0, PostgreSQL 18.6 and PostGIS 3.6.2. The baseline SQL migration was applied directly with `psql -X -v ON_ERROR_STOP=1 -f server/prisma/migrations/20250823200415_init/migration.sql` against the disposable review database. The query matched 34 of 6,002 rows. Other local build work was running, so these values describe this run.

| Boundary | Runs | Median | p95 |
| --- | ---: | ---: | ---: |
| SQL list execution | 30 | 29.25 ms | 114.17 ms |
| SQL count execution | 30 | 24.38 ms | 48.72 ms |
| Loopback HTTP request through parsed JSON | 30 | 308.76 ms | 601.99 ms |

Representative `EXPLAIN (ANALYZE, BUFFERS)` output, condensed from the JSON plans:

```text
LIST  Limit (10 rows; 52.567 ms execution; shared hit=2 read=93)
  Sort (top-N heapsort; urgency and createdAt DESC)
    Hash Left Join on assignedToId
      Hash Join on createdById
        Seq Scan on sos_requests (34 rows; removed 5968; shared read=93)
          Filter: (location <-> '(77.209,28.6139)'::point) <= 0.09009009009009009
        Hash over users (creator)
      Hash over users (assignee)

COUNT Aggregate (1 row; 26.560 ms execution; shared hit=43 read=51)
  Hash Join on createdById
    Seq Scan on sos_requests (34 rows; removed 5968; shared hit=42 read=51)
      Filter: (location <-> '(77.209,28.6139)'::point) <= 0.09009009009009009
    Hash over users (creator)
```

Both queries scanned `sos_requests` sequentially and evaluated the predicate as a filter. The GiST point operator class's distance support applies to `ORDER BY location <-> point(...)`, while containment has its own indexable operators. The scalar distance inequality did not produce a GiST index condition, and the list orders by urgency and creation time. These results supply no comparable performance baseline, so any claim of a reduction remains unsupported.

## Résumé wording

- Integrated SOS persistence and nearby-request filtering into Raahat's Express backend using native PostgreSQL points and a GiST index on SOS locations.
- Integrated Raahat's React/Vite demo and adapted the SOS controls, incident map and relief gallery for mobile layouts.

The first bullet describes repository integration evidenced by the initial deployment commit. Individual authorship of the underlying SQL, migration and legacy UI remains unconfirmed.

## Interview answer

Raahat's prototype saves longitude first and latitude second in a native PostgreSQL point. When an operator asks for nearby SOS requests, the backend compares Euclidean distance between those points against the requested radius divided by 111,000. That creates a circle in degree coordinates. One degree of latitude is roughly 111 kilometres, while one degree of longitude shrinks by the cosine of latitude, so the ground search gets narrower east–west farther from the equator. The approximation also breaks at the antimeridian. We chose GiST because PostgreSQL can use it for spatial containment and nearest-neighbour ordering. Our distance inequality and urgency sort used a sequential scan in the local plan. For exact kilometre boundaries I'd use PostGIS geography with ST_DWithin, add a matching GiST index and verify the plan.
