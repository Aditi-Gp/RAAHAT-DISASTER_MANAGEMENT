INSERT INTO users (email, password, "fullName", phone, location, "updatedAt")
VALUES ('legacy@example.invalid', 'fixture', 'Synthetic legacy user', 'synthetic-legacy', point(20,60), now());

INSERT INTO sos_requests (text, location, category, urgency, "createdById", "updatedAt")
SELECT 'Synthetic existing SOS', point(20.01,60), 'Flood', 'High', id, now()
FROM users WHERE email = 'legacy@example.invalid';
