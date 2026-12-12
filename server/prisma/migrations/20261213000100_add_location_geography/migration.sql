BEGIN;
SET LOCAL lock_timeout = '5s';

-- Reject invalid legacy values before PostGIS can normalize them.
ALTER TABLE "users" ADD CONSTRAINT "users_location_bounds"
  CHECK (location IS NULL OR (location[0] BETWEEN -180 AND 180 AND location[1] BETWEEN -90 AND 90));
ALTER TABLE "sos_requests" ADD CONSTRAINT "sos_location_bounds"
  CHECK (location[0] BETWEEN -180 AND 180 AND location[1] BETWEEN -90 AND 90);

ALTER TABLE "users" ADD COLUMN "location_geography" geography(Point, 4326);
ALTER TABLE "sos_requests" ADD COLUMN "location_geography" geography(Point, 4326);

CREATE FUNCTION "sync_location_geography"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.location_geography := ST_SetSRID(ST_MakePoint(NEW.location[0], NEW.location[1]), 4326)::geography;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "users_sync_location_geography"
  BEFORE INSERT OR UPDATE OF location, location_geography ON "users"
  FOR EACH ROW EXECUTE FUNCTION "sync_location_geography"();
CREATE TRIGGER "sos_sync_location_geography"
  BEFORE INSERT OR UPDATE OF location, location_geography ON "sos_requests"
  FOR EACH ROW EXECUTE FUNCTION "sync_location_geography"();

UPDATE "users" SET "location_geography" = NULL WHERE location IS NOT NULL;
UPDATE "sos_requests" SET "location_geography" = NULL;

ALTER TABLE "sos_requests" ALTER COLUMN "location_geography" SET NOT NULL;
ALTER TABLE "users" ADD CONSTRAINT "users_location_geography_nulls"
  CHECK ((location IS NULL) = (location_geography IS NULL));
CREATE INDEX "users_location_geography_idx" ON "users" USING GIST ("location_geography");
CREATE INDEX "sos_requests_location_geography_idx" ON "sos_requests" USING GIST ("location_geography");

COMMIT;
