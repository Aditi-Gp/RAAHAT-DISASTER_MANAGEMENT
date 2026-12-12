# Raahat system status

Reviewed on 11 December 2026. Local baseline was `main` at `c2c21944c4d62c0d5441cbf9fd2a7658be55731d`. Local changes are pending release. The public domain matched the React demo's layout, maps, sample data and pre-fix wording. The host's build commit and deployment settings require owner confirmation.

| Feature | Public demo | Prototype implementation |
| --- | --- | --- |
| SOS and incident map | **Simulated.** The page showed a rescue form and operational wording at review time. The local fix uses a sample-only interaction and labels the map, relief metrics and response estimates. | **Implemented locally.** `server/routes/user.js` and `server/routes/sos.js` store coordinates, create a request and support list, assignment and resolution. |
| AI classification | **Simulated.** The response flow is illustrative. | **Partial.** `server/services/aiService.js` calls the Python classifier and falls back to keyword classification. The SOS response currently labels both outcomes as AI Service. Model accuracy and hosted integration need evidence. |
| Analytics and forecasting | **Simulated.** The site uses illustrative figures. | **Partial.** `client/src/pages/InsightsPage.tsx` implements charts. Predictive forecasting is unsubstantiated. |
| Traffic-aware routing | **Planned.** The public map shows illustrative locations. | **Partial.** `client/src/components/DisasterMap.tsx` and `client/src/utils/openRouteService.ts` contain route UI and route-provider code. Live traffic awareness and real-world safe routing need evidence. |
| Responder assignment | **Simulated.** No public SOS action connects to responders. | **Partial.** Role-protected manual assignment and status updates exist. PostGIS candidate discovery passed local tests. Automatic dispatch and skill matching remain unverified. |
| Alerts | **Simulated.** No SOS notification integration in `frontend/`. | **Partial.** The standalone HTTP process can emit the existing in-app SOS event. The admin candidate endpoint keeps delivery disabled pending authenticated recipient routing. |
| Shelter availability | **Simulated.** Shelter counts are illustrative. | **Partial.** The API proxies to an external tunnel and `shelterAgent/` includes example shelter data. Live occupancy, staffing and capacity need provider evidence. |
| PostgreSQL nearby search | **Outside public demo scope.** The map uses fixed sample points. | **Verified locally.** PostGIS WGS84 geography, meter-based radius filtering, and geography GiST indexes. [Migration and local evidence](docs/GEOSPATIAL_ENGINEERING.md). Hosted database and latency remain unverified. |

See the [setup and SOS workflow](README.md). The public site still requires release of the demo wording changes through its hosting deployment.
