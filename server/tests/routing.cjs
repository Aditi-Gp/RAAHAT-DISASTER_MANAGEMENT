const assert = require("node:assert/strict");
const { once } = require("node:events");
const http = require("node:http");
const path = require("node:path");
const express = require("express");

const authPath = require.resolve("../middleware/auth");
require.cache[authPath] = {
  id: authPath,
  filename: authPath,
  loaded: true,
  exports: {
    protect: (req, res, next) => {
      if (req.headers.authorization === "Bearer test-token") {
        req.user = { id: 1, role: "USER" };
        return next();
      }
      return res.status(401).json({ success: false, message: "Unauthorized" });
    },
  },
};

const routingRouter = require(path.resolve(__dirname, "../routes/routing"));

async function run() {
  let osrmHandler = (_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        code: "Ok",
        routes: [
          {
            distance: 4250.5,
            duration: 540.2,
            geometry: {
              type: "LineString",
              coordinates: [
                [77.209, 28.6139],
                [77.215, 28.62],
              ],
            },
          },
        ],
      })
    );
  };

  const mockOsrm = http.createServer((req, res) => osrmHandler(req, res));
  mockOsrm.listen(0, "127.0.0.1");
  await once(mockOsrm, "listening");
  const osrmBaseUrl = `http://127.0.0.1:${mockOsrm.address().port}`;

  const app = express();
  app.use(express.json());
  app.use("/api/routing", routingRouter);

  const apiServer = app.listen(0, "127.0.0.1");
  await once(apiServer, "listening");
  const apiBaseUrl = `http://127.0.0.1:${apiServer.address().port}`;

  async function postRoute(body, token = "Bearer test-token") {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = token;
    const response = await fetch(`${apiBaseUrl}/api/routing/route`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  const validPayload = {
    origin: { latitude: 28.6139, longitude: 77.209 },
    destination: { latitude: 28.62, longitude: 77.215 },
  };

  try {
    delete process.env.OSRM_BASE_URL;

    // 1. Auth required
    const unauth = await postRoute(validPayload, null);
    assert.equal(unauth.status, 401);

    // 2. Invalid coordinates rejected
    for (const bad of [
      {},
      { origin: { latitude: 91, longitude: 77 }, destination: validPayload.destination },
      { origin: validPayload.origin, destination: { latitude: 28, longitude: 181 } },
      { origin: { latitude: "28.6", longitude: 77.2 }, destination: validPayload.destination },
    ]) {
      const invalid = await postRoute(bad);
      assert.equal(invalid.status, 400, JSON.stringify(bad));
    }

    // 3. Missing OSRM_BASE_URL returns 503
    const unconfigured = await postRoute(validPayload);
    assert.equal(unconfigured.status, 503);

    // 4. Valid OSRM route succeeds and returns GeoJSON LineString coordinates
    process.env.OSRM_BASE_URL = osrmBaseUrl;
    let requestedUrl = "";
    osrmHandler = (req, res) => {
      requestedUrl = req.url;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              distance: 4250.5,
              duration: 540.2,
              geometry: {
                type: "LineString",
                coordinates: [
                  [77.209, 28.6139],
                  [77.212, 28.617],
                  [77.215, 28.62],
                ],
              },
            },
          ],
        })
      );
    };
    const ok = await postRoute(validPayload);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.success, true);
    assert.equal(ok.body.data.distanceMeters, 4250.5);
    assert.equal(ok.body.data.durationSeconds, 540.2);
    assert.equal(ok.body.data.coordinates.length, 3);
    assert.ok(requestedUrl.startsWith("/route/v1/driving/77.209,28.6139;77.215,28.62?"));

    // 5. NoRoute / NoSegment returns 422
    osrmHandler = (_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: "NoRoute", routes: [] }));
    };
    const noRoute = await postRoute(validPayload);
    assert.equal(noRoute.status, 422);

    // 6. Malformed OSRM payload returns 503
    osrmHandler = (_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: "Ok", routes: [{ distance: -1, duration: 10 }] }));
    };
    const badUpstream = await postRoute(validPayload);
    assert.equal(badUpstream.status, 503);

    console.log("PASS: OSRM routing endpoint tests passed (auth, validation, 503 unconfigured, 200 route, 422 NoRoute, 503 malformed).");
  } finally {
    delete process.env.OSRM_BASE_URL;
    await new Promise((resolve) => apiServer.close(resolve));
    await new Promise((resolve) => mockOsrm.close(resolve));
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
