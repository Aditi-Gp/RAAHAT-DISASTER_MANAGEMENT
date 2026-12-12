const { Prisma } = require("@prisma/client");
const { query } = require("express-validator");

const MAX_RADIUS_METERS = 1_000_000;

function coordinates(optional = false) {
  return [
    ["latitude", 90],
    ["longitude", 180],
  ].map(([field, bound]) => {
    const validator = query(field);
    if (optional) validator.optional();
    return validator.isString().bail().isFloat({ min: -bound, max: bound });
  });
}

function radiusInMeters() {
  return query("radius")
    .optional()
    .isString()
    .bail()
    .isFloat({ min: 0, max: MAX_RADIUS_METERS })
    .withMessage(`Radius must be between 0 and ${MAX_RADIUS_METERS} metres`);
}

function geographyPoint(longitude, latitude) {
  return Prisma.sql`ST_SetSRID(ST_MakePoint(${Number(longitude)}, ${Number(latitude)}), 4326)::geography`;
}

module.exports = { coordinates, radiusInMeters, geographyPoint };
