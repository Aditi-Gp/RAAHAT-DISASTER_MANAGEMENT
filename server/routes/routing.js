const express = require("express");
const { protect } = require("../middleware/auth");

const router = express.Router();

function validCoordinate(value) {
  return value && Number.isFinite(value.latitude) && Math.abs(value.latitude) <= 90
    && Number.isFinite(value.longitude) && Math.abs(value.longitude) <= 180;
}

router.post("/route", protect, async (req, res) => {
  const { origin, destination } = req.body ?? {};
  if (!validCoordinate(origin) || !validCoordinate(destination)) {
    return res.status(400).json({ success: false, message: "Provide valid origin and destination coordinates" });
  }

  try {
    if (!process.env.OSRM_BASE_URL) {
      return res.status(503).json({ success: false, message: "Road routing is not configured" });
    }
    const endpoint = new URL(process.env.OSRM_BASE_URL);
    if (!["http:", "https:"].includes(endpoint.protocol)) throw new Error("Invalid routing protocol");
    const coordinates = [origin, destination].map(point => `${point.longitude},${point.latitude}`).join(";");
    endpoint.pathname = `${endpoint.pathname.replace(/\/$/, "")}/route/v1/driving/${coordinates}`;
    endpoint.search = new URLSearchParams({ overview: "full", geometries: "geojson", steps: "false",
      radiuses: "1000;1000" }).toString();

    const response = await fetch(endpoint, {
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    const payload = await response.json();
    if (payload.code === "NoRoute" || payload.code === "NoSegment") {
      return res.status(422).json({ success: false, message: "No road route found for these locations" });
    }
    const route = payload.routes?.[0];
    const line = route?.geometry?.coordinates;
    if (!response.ok || payload.code !== "Ok" || route?.geometry?.type !== "LineString"
      || !Array.isArray(line) || line.length < 2
      || !line.every(point => Array.isArray(point) && point.length === 2
        && validCoordinate({ longitude: point[0], latitude: point[1] }))
      || !Number.isFinite(route.distance) || route.distance < 0
      || !Number.isFinite(route.duration) || route.duration < 0) {
      throw new Error("Invalid routing response");
    }
    return res.json({ success: true, data: {
      distanceMeters: route.distance,
      durationSeconds: route.duration,
      coordinates: line,
    } });
  } catch {
    return res.status(503).json({ success: false, message: "Road routing is temporarily unavailable" });
  }
});

module.exports = router;
