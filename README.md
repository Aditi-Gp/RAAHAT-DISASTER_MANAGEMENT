# Raahat disaster response demo

[Public demo](https://www.raahat.site/) · [Historical project video](https://youtu.be/51lw5EzS2As) (playback unverified during the review)

Demo using simulated incident data. This site does not dispatch emergency services.

## Repository map

| Directory | Role |
| --- | --- |
| `frontend/` | Vite and React demo matching the public site's design. Its SOS, map markers, response metrics and relief scenarios run in the browser with sample data. External requests load fonts, illustrative photos, Leaflet and base-map tiles. The SOS action uses React state only. |
| `client/` | Earlier React application with API-backed authentication, dashboards, SOS and map screens. The former HTTP S3 link referred to this iteration. |
| `server/` | Express API and Prisma schema. `index.js` starts HTTP and Socket.IO. `lambda.js` and `serverless.yml` describe a Lambda deployment path. |
| `llm/` | Python text-classification service with model training and API code. |
| `shelterAgent/` | Separate Python nearby-shelter prototype. The Express shelter route currently targets a configured-in-source external tunnel. |

The root npm scripts point at `frontend/` and `server/`. The public demo matches `frontend/` and has no backend dependency for its SOS. The hosted build commit, a deployed API, and the state of its database require deployment evidence. See [SYSTEM_STATUS.md](SYSTEM_STATUS.md) for feature and verification status.

## Run the demo locally

Use Node.js 24 and npm. From the repository root:

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
npm.cmd --prefix frontend run dev -- --host 127.0.0.1
```

Open the localhost URL printed by Vite. Try the SOS simulation with the sample incident. Close and reopen it to start a new simulation. The demo requires no API keys, database, or personal contact data.

Run `node frontend/tests/sos-demo.cjs` to check the SOS interaction with mocked React state and blocked fetch. The [backend review](REVIEW.md) has the full verification and benchmark results.

## Run the prototype backend locally

Provision a disposable PostgreSQL database with PostGIS available. Set local-only `DATABASE_URL` and `JWT_SECRET` in your shell or in `server/.env` using [the template](server/.env.example). Use shell variables to point at the disposable database if an existing file contains settings you need to keep. To install and start against the disposable database:

```powershell
npm.cmd --prefix server ci
npm.cmd --prefix server run prisma:generate
npm.cmd --prefix server run prisma:deploy
npm.cmd --prefix server start
```

The API defaults to port 5000. Optional Cloudinary settings are for uploads. Optional classifier and disaster-analysis URLs default to local services on ports 8001 and 8002. For isolated review testing, use the mocked classifier and Socket.IO emitter in [the SOS review test](server/tests/sos-review.cjs). The legacy client can be started with `npm.cmd --prefix client ci` and `npm.cmd --prefix client run dev`. It uses `VITE_API_BASE_URL` (default `http://localhost:5000/api`). Map and routing integrations may require provider configuration.

## How the SOS workflow finds nearby requests

The prototype API saves a verified user's position with `PUT /api/user/location`. When the user submits text to `POST /api/sos`, the server copies their saved position, classifies the text and writes a new SOS. The HTTP server can emit an in-app Socket.IO event. An authorised operator can list or assign requests in the prototype.

[The geography migration](server/prisma/migrations/20261213000100_add_location_geography/migration.sql) adds an indexed WGS84 geography column for SOS and user locations. Existing writes still use `point(longitude, latitude)`. Database triggers synchronize the geography columns in the same transaction and the migration backfills existing rows.

[The nearby SOS query](server/routes/sos.js) uses PostGIS to measure distance over the Earth's surface. The radius and the returned `distanceMeters` are in metres. Coordinates are optional on the SOS list. When supplied, both are required and the default radius is 10,000 metres. Results keep the urgency and creation-time order by default. Use `sort=distance` with a search centre for nearest-first results.

Nearby responder lookup also uses PostGIS. The legacy notification endpoint returns candidates with delivery disabled pending authenticated recipient routing. See the [geospatial engineering notes](docs/GEOSPATIAL_ENGINEERING.md) for the API contract, migration, and test commands.
