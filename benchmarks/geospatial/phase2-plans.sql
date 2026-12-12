\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'raahat_geospatial' THEN
    RAISE EXCEPTION 'Use the disposable raahat_geospatial database';
  END IF;
END;
$$;

INSERT INTO sos_requests (text, location, category, urgency, "createdById", "updatedAt")
SELECT 'Synthetic plan fixture',
  CASE WHEN i <= 5000 THEN point(76.8 + (i * 7919 % 800) / 1000.0, 28.2 + (i * 104729 % 799) / 1000.0)
       ELSE point(68 + (i * 7919 % 29000) / 1000.0, 8 + (i * 104729 % 27000) / 1000.0)
  END,
  'Test', 'High', u.id, now()
FROM generate_series(1::bigint, 50000::bigint) i
CROSS JOIN (SELECT id FROM users WHERE email = 'legacy@example.invalid') u;

INSERT INTO users (email, password, "fullName", phone, role, location, "isVerified", "updatedAt")
SELECT 'resource-' || i || '@plan.example.invalid', 'fixture', 'Synthetic resource', 'synthetic-plan-' || i,
  'VOLUNTEER',
  CASE WHEN i <= 1000 THEN point(76.9 + (i * 7919 % 600) / 1000.0, 28.3 + (i * 104729 % 599) / 1000.0)
       ELSE point(68 + (i * 7919 % 29000) / 1000.0, 8 + (i * 104729 % 27000) / 1000.0)
  END,
  true, now()
FROM generate_series(1::bigint, 10000::bigint) i;
ANALYZE sos_requests;
ANALYZE users;

\echo Native SOS count
EXPLAIN (ANALYZE, BUFFERS)
SELECT count(*) FROM sos_requests
WHERE location <-> point(77.2, 28.6) <= 10000.0 / 111000;

\echo Geography SOS count
EXPLAIN (ANALYZE, BUFFERS)
SELECT count(*) FROM sos_requests
WHERE ST_DWithin(location_geography, ST_SetSRID(ST_MakePoint(77.2, 28.6), 4326)::geography, 10000);

\echo Geography SOS list with distance ordering
EXPLAIN (ANALYZE, BUFFERS)
SELECT s.id, s.text, s.location[0] AS longitude, s.location[1] AS latitude,
  s.status, s.category, s.urgency, s."createdAt", s."updatedAt",
  u."fullName" AS "createdBy", a."fullName" AS "assignedTo",
  ST_Distance(s.location_geography, search.center) AS "distanceMeters"
FROM sos_requests s
JOIN users u ON s."createdById" = u.id
LEFT JOIN users a ON s."assignedToId" = a.id
CROSS JOIN (SELECT ST_SetSRID(ST_MakePoint(77.2, 28.6), 4326)::geography AS center) search
WHERE ST_DWithin(s.location_geography, search.center, 10000)
ORDER BY "distanceMeters",
  CASE s.urgency WHEN 'Critical' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 WHEN 'Low' THEN 4 END,
  s."createdAt" DESC, s.id DESC
LIMIT 10;

\echo Geography responder search
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, ST_Distance(location_geography, search.center) AS "distanceMeters"
FROM users
CROSS JOIN (SELECT ST_SetSRID(ST_MakePoint(77.2, 28.6), 4326)::geography AS center) search
WHERE role = 'VOLUNTEER' AND "isAvailable" AND "isVerified"
  AND ST_DWithin(location_geography, search.center, 10000)
ORDER BY "distanceMeters", id LIMIT 50;

\echo Geography SOS count with geography index absent
DROP INDEX sos_requests_location_geography_idx;
EXPLAIN (ANALYZE, BUFFERS)
SELECT count(*) FROM sos_requests
WHERE ST_DWithin(location_geography, ST_SetSRID(ST_MakePoint(77.2, 28.6), 4326)::geography, 10000);

ROLLBACK;
