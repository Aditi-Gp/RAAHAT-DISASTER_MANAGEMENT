const assert = require("node:assert/strict");
const { once } = require("node:events");
const { performance } = require("node:perf_hooks");
const { PrismaClient } = require("@prisma/client");
const express = require("express");
const jwt = require("jsonwebtoken");
const ai = require("../services/aiService");

const url = new URL(process.env.DATABASE_URL);
assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
assert.ok(["/raahat_review", "/raahat_geospatial_regression"].includes(url.pathname),
  "Use a disposable migrated review database");
assert.ok(process.env.JWT_SECRET, "Set a local test JWT secret");
const prisma = new PrismaClient();
const alerts = [];
global.io = { emit: (...event) => alerts.push(event) };
let classifierFails = false;
ai.classifySOSText = async () => {
  if (classifierFails) throw new Error("Synthetic classifier failure");
  return { category: "Flood", urgency: "High" };
};

function summarize(times) {
  const sorted = times.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  const median = (sorted[middle - 1] + sorted[middle]) / 2;
  return { runs: sorted.length, medianMs: median, p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] };
}

async function run() {
  assert.equal(await prisma.user.count(), 0, "Start with an empty migrated review database");
  const app = express();
  app.use(express.json());
  app.use("/api/user", require("../routes/user"));
  app.use("/api/sos", require("../routes/sos"));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");

  async function request(path, user, method = "GET", body) {
    const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET);
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  try {
    const [user, admin, volunteerA, volunteerB] = await Promise.all(
      ["USER", "ADMIN", "VOLUNTEER", "VOLUNTEER"].map((role, index) =>
        prisma.user.create({ data: {
          role, fullName: `Synthetic ${index}`, email: `review-${index}@example.invalid`,
          password: "unused-test-value", phone: `synthetic-${index}`, isVerified: true,
        } })
      )
    );
    const payload = { text: "Synthetic flood exercise" };
    assert.equal((await request("/sos", user, "POST", payload)).status, 400);
    assert.equal((await request("/user/location", user, "PUT", { latitude: 91, longitude: 12 })).status, 400);
    assert.equal((await request("/user/location", user, "PUT", { latitude: 0, longitude: 181 })).status, 400);
    assert.equal((await request("/sos?latitude=0", admin)).status, 400);
    assert.equal((await request("/sos?latitude=0&longitude=181", admin)).status, 400);
    const location = { latitude: 0, longitude: 12.25 };
    const updated = await request("/user/location", user, "PUT", { latitude: "0", longitude: "12.25" });
    assert.equal(updated.status, 200);
    assert.deepEqual(updated.body.data.user.location, location);
    assert.deepEqual((await request("/user/me", user)).body.data.user.location, location);
    assert.equal((await request("/sos", user, "POST", { text: Array(10).fill("x") })).status, 400);

    const first = await request("/sos", user, "POST", payload);
    const duplicate = await request("/sos", user, "POST", payload);
    assert.equal(first.status, 201);
    assert.equal(duplicate.status, 201);
    const id = first.body.data.sos.id;
    assert.notEqual(id, duplicate.body.data.sos.id);
    assert.deepEqual(first.body.data.sos.location, location);
    const [stored] = await prisma.$queryRaw`SELECT location[0] AS longitude, location[1] AS latitude FROM sos_requests WHERE id = ${id}`;
    assert.deepEqual(stored, location);
    assert.equal(alerts.length, 2);
    assert.ok(alerts.every(([event]) => event === "new-sos"));

    const nearby = await request("/sos?latitude=0&longitude=12.25&radius=10000&status=NEW", admin);
    assert.equal(nearby.status, 200);
    assert.equal(nearby.body.data.pagination.total, 2);
    const far = await request("/sos?latitude=60&longitude=12.25&radius=10000", admin);
    assert.equal(far.status, 200);
    assert.deepEqual(far.body.data.sosRequests, []);
    assert.equal(far.body.data.pagination.total, 0);

    classifierFails = true;
    const failure = await request("/sos", user, "POST", payload);
    assert.equal(failure.status, 500);
    assert.equal(await prisma.sOS.count(), 2);
    assert.equal(alerts.length, 2);

    const assigned = await Promise.all([volunteerA, volunteerB].map(volunteer =>
      request(`/sos/${id}/assign`, admin, "PUT", { volunteerId: volunteer.id })
    ));
    assert.deepEqual(assigned.map(result => result.status).sort(), [200, 409]);
    const winner = assigned.find(result => result.status === 200).body.data.sos.assignedToId;
    assert.equal((await prisma.sOS.findUnique({ where: { id } })).assignedToId, winner);
    console.log("PASS: validation, SOS creation, axis order, nearby and empty lists, failed creation, and competing assignments. Duplicate POSTs produced two rows and two mocked events.");

    await prisma.$executeRaw`
      INSERT INTO sos_requests (text, location, status, category, urgency, "createdById", "createdAt", "updatedAt")
      SELECT 'Synthetic review row',
        CASE WHEN i <= 600 THEN
          point(76.9 + (i * 7919 % 600) / 1000.0, 28.3 + (i * 104729 % 599) / 1000.0)
        ELSE point(68 + (i * 7919 % 29000) / 1000.0, 8 + (i * 104729 % 27000) / 1000.0)
        END,
        'NEW', 'Flood', 'High', ${user.id}, NOW(), NOW()
      FROM generate_series(1, 6000) i
    `;
    await prisma.$executeRaw`ANALYZE sos_requests`;
    await prisma.$executeRaw`ANALYZE users`;
    const rows = await prisma.sOS.count();
    const path = "/sos?latitude=28.6139&longitude=77.2090&radius=10000";
    for (let i = 0; i < 5; i++) assert.equal((await request(path, admin)).status, 200);
    const apiTimes = [];
    let matches;
    for (let i = 0; i < 30; i++) {
      const started = performance.now();
      const result = await request(path, admin);
      apiTimes.push(performance.now() - started);
      assert.equal(result.status, 200);
      matches = result.body.data.pagination.total;
    }
    console.log(JSON.stringify({ rows, matches, geographyLoopbackApi: summarize(apiTimes) }));

    const listPlan = () => prisma.$queryRaw`
      EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      SELECT s.id, s.text, s.location[0] AS longitude, s.location[1] AS latitude,
        s.status, s.category, s.urgency, s."createdAt", s."updatedAt",
        u."fullName" AS "createdBy", a."fullName" AS "assignedTo"
      FROM sos_requests s
      JOIN users u ON s."createdById" = u.id
      LEFT JOIN users a ON s."assignedToId" = a.id
      WHERE s.location <-> point(77.2090, 28.6139) <= 10000.0 / 111000
      ORDER BY CASE s.urgency WHEN 'Critical' THEN 1 WHEN 'High' THEN 2
        WHEN 'Medium' THEN 3 WHEN 'Low' THEN 4 END, s."createdAt" DESC
      LIMIT 10 OFFSET 0
    `;
    const countPlan = () => prisma.$queryRaw`
      EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      SELECT COUNT(*) AS total FROM sos_requests s JOIN users u ON s."createdById" = u.id
      WHERE s.location <-> point(77.2090, 28.6139) <= 10000.0 / 111000
    `;
    // Preserve the earlier native-point SQL as a historical comparison.
    for (const [name, explain] of [["native-list", listPlan], ["native-count", countPlan]]) {
      const samples = [];
      for (let i = 0; i < 30; i++) {
        const [row] = await explain();
        const [plan] = row["QUERY PLAN"];
        samples.push(plan["Execution Time"]);
        if (i === 0) console.log(JSON.stringify({ name, plan }));
      }
      console.log(JSON.stringify({ name, dbExecution: summarize(samples) }));
    }

    const distances = await prisma.$queryRaw`
      SELECT lat, dx, dy,
        ROUND(ST_Distance(ST_SetSRID(ST_MakePoint(0, lat), 4326)::geography,
          ST_SetSRID(ST_MakePoint(dx, lat + dy), 4326)::geography)::numeric, 1)::float8 AS "groundMetres",
        point(0, lat) <-> point(dx, lat + dy) <= 10000.0 / 111000 AS included
      FROM (VALUES (0.0, 0.089, 0.0), (0.0, 0.091, 0.0), (0.0, 0.08, 0.08),
        (60.0, 0.178, 0.0), (60.0, 0.181, 0.0), (60.0, 0.089, 0.0)) AS v(lat, dx, dy)
    `;
    assert.deepEqual(distances.map(row => row.included), [true, false, false, false, false, true]);
    console.log(JSON.stringify({ distances }));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
