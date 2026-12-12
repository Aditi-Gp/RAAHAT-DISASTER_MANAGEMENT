const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const jwt = require("jsonwebtoken");
const { PrismaClient } = require("@prisma/client");
const { cases } = require("./fixtures/wgs84-distances.json");

const database = new URL(process.env.DATABASE_URL);
assert.ok(["127.0.0.1", "localhost"].includes(database.hostname));
assert.equal(database.pathname, "/raahat_geospatial", "Use the disposable test database");
assert.ok(process.env.JWT_SECRET, "Set a local test signing secret");

const prisma = new PrismaClient();
const app = express();
require("../services/aiService").classifySOSText = async () => ({ category: "Test", urgency: "Low" });
app.use(express.json());
app.use("/sos", require("../routes/sos"));
app.use("/user", require("../routes/user"));
app.use("/admin", require("../routes/admin"));

async function run() {
  assert.equal(await prisma.user.count({ where: { email: { endsWith: "@geo.example.invalid" } } }), 0,
    "Start with fresh synthetic fixtures");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  async function request(path, actor, method = "GET", body) {
    const token = jwt.sign({ userId: actor.id }, process.env.JWT_SECRET);
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  try {
    const legacy = await prisma.$queryRaw`
      SELECT ST_X(s.location_geography::geometry) AS longitude,
        ST_Y(s.location_geography::geometry) AS latitude,
        ST_SRID(s.location_geography::geometry) AS srid
      FROM sos_requests s JOIN users u ON u.id = s."createdById"
      WHERE u.email = 'legacy@example.invalid'
    `;
    assert.deepEqual(legacy, [{ longitude: 20.01, latitude: 60, srid: 4326 }]);
    const indexes = await prisma.$queryRaw`
      SELECT indexname, indexdef FROM pg_indexes WHERE indexname IN
        ('sos_requests_location_geography_idx', 'users_location_geography_idx')
    `;
    assert.equal(indexes.length, 2);
    assert.ok(indexes.every(index => index.indexdef.includes("USING gist (location_geography)")));

    const [admin, author, volunteer] = await Promise.all(
      ["ADMIN", "USER", "VOLUNTEER"].map((role, index) =>
        prisma.user.create({ data: {
          role, isVerified: true, fullName: `Synthetic ${role}`, password: "fixture",
          email: `${index}@geo.example.invalid`, phone: `synthetic-geo-${index}`,
        } }))
    );
    const [nullLocation] = await prisma.$queryRaw`
      SELECT location_geography IS NULL AS missing FROM users WHERE id = ${admin.id}
    `;
    assert.equal(nullLocation.missing, true);
    const update = await request("/user/location", author, "PUT", { latitude: 28.6, longitude: 77.2 });
    assert.equal(update.status, 200, JSON.stringify(update.body));
    const created = await request("/sos", author, "POST", { text: "Synthetic test SOS record" });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const sosId = created.body.data.sos.id;
    const [stored] = await prisma.$queryRaw`
      SELECT ST_X(location_geography::geometry) AS longitude, ST_Y(location_geography::geometry) AS latitude
      FROM sos_requests WHERE id = ${sosId}
    `;
    assert.deepEqual(stored, { longitude: 77.2, latitude: 28.6 });
    assert.equal((await request("/user/location", volunteer, "PUT", { latitude: 28.6, longitude: 77.22 })).status, 200);
    const volunteerSearch = "/user/nearby?latitude=28.6&longitude=77.2&radius=10000&roles=VOLUNTEER";
    const nearbyVolunteer = await request(volunteerSearch, admin);
    assert.equal(nearbyVolunteer.status, 200, JSON.stringify(nearbyVolunteer.body));
    assert.equal(nearbyVolunteer.body.data.users[0].id, volunteer.id);
    assert.ok(nearbyVolunteer.body.data.users[0].distanceMeters > 1900);
    assert.equal((await request(volunteerSearch, author)).status, 403);
    const available = await request("/admin/volunteers/available?latitude=28.6&longitude=77.2", admin);
    assert.equal(available.status, 200, JSON.stringify(available.body));
    assert.equal(available.body.data[0].distance_meters, nearbyVolunteer.body.data.users[0].distanceMeters);
    const preview = await request("/admin/notify-responders", admin, "POST", { sosId });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.equal(preview.body.data.volunteers[0].id, volunteer.id);
    assert.equal(preview.body.data.notifiedVolunteers, 0);

    for (const testCase of cases) {
      const ids = new Map();
      for (const point of testCase.points) {
        const [row] = await prisma.$queryRaw`
          INSERT INTO sos_requests (text, location, category, urgency, "createdById", "updatedAt")
          VALUES ('Synthetic geographic fixture', point(${point.lon}, ${point.lat}), 'Test', 'High', ${author.id}, now())
          RETURNING id
        `;
        ids.set(row.id, point.meters);
      }
      const search = new URLSearchParams({ latitude: testCase.lat, longitude: testCase.lon,
        radius: testCase.radius, sort: "distance", limit: 100, status: "NEW" });
      const result = await request(`/sos?${search}`, admin);
      assert.equal(result.status, 200, JSON.stringify(result.body));
      const matched = result.body.data.sosRequests.filter(row => ids.has(row.id));
      const expected = [...ids].filter(([, meters]) => meters <= testCase.radius)
        .sort((a, b) => a[1] - b[1]);
      assert.deepEqual(matched.map(row => row.id), expected.map(([id]) => id), testCase.name);
      for (const row of matched) assert.ok(Math.abs(row.distanceMeters - ids.get(row.id)) < 0.01, testCase.name);
      console.log(`PASS ${testCase.name}: ${matched.length}/${ids.size}, distances within 1 cm of GeographicLib`);
    }

    const priority = await request("/sos?latitude=28.6&longitude=77.2&radius=10000&limit=1", admin);
    assert.equal(priority.status, 200, JSON.stringify(priority.body));
    assert.equal(priority.body.data.sosRequests[0].urgency, "High");
    assert.ok(priority.body.data.pagination.total > 1);
    for (const path of [
      "/sos?latitude=91&longitude=0", "/sos?latitude=0&longitude=181",
      "/sos?latitude=null&longitude=0", "/sos?latitude=0", "/sos?sort=distance",
      "/sos?latitude=0&longitude=0&radius=-1", "/sos?latitude=0&longitude=0&radius=1000001",
      "/sos?latitude=0&latitude=1&longitude=0", "/user/nearby?latitude=0&longitude=0&roles=INVALID",
      "/admin/volunteers/available?latitude=0&longitude=181",
    ]) assert.equal((await request(path, admin)).status, 400, path);
    await assert.rejects(prisma.$executeRaw`
      UPDATE users SET location = point(181, 0) WHERE id = ${author.id}
    `);
    await prisma.$executeRaw`UPDATE users SET location = NULL WHERE id = ${volunteer.id}`;
    assert.equal((await request(volunteerSearch, admin)).body.data.users.length, 0);
    console.log("PASS: migration parity, GiST definitions, API contracts, validation, null and responder behaviour.");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
