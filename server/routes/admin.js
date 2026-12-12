const express = require("express");
const { PrismaClient } = require("@prisma/client");
const { protect, authorize } = require("../middleware/auth");
const { body, param, validationResult } = require("express-validator");

const { coordinates, geographyPoint } = require("../services/geography");

const router = express.Router();
const prisma = new PrismaClient();

// Volunteer Verification (admin role)
// GET /api/admin/volunteers/unverified
router.get(
  "/volunteers/unverified",
  protect,
  authorize("ADMIN", "SUPER_ADMIN"),
  async (req, res) => {
    try {
      const unverified = await prisma.user.findMany({
        where: { role: "VOLUNTEER", isVerified: false },
        select: {
          id: true,
          fullName: true,
          email: true,
          isVerified: true,
          isAvailable: true,
        },
      });
      res.json({ success: true, data: unverified });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: "Failed to fetch unverified volunteers",
        error: error.message,
      });
    }
  }
);

// PUT /api/admin/volunteers/verify/:id
router.put(
  "/volunteers/verify/:id",
  protect,
  authorize("ADMIN", "SUPER_ADMIN"),
  [param("id").isInt()],
  async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const updated = await prisma.user.update({
        where: { id },
        data: { isVerified: true },
      });
      res.json({ success: true, message: "Volunteer verified", data: updated });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: "Failed to verify volunteer",
        error: error.message,
      });
    }
  }
);

// Volunteer Availability (volunteer role)
// PUT /api/volunteer/status
router.put(
  "/volunteer/status",
  protect,
  authorize("VOLUNTEER"),
  [body("isAvailable").isBoolean()],
  async (req, res) => {
    try {
      const { isAvailable } = req.body;
      const updated = await prisma.user.update({
        where: { id: req.user.id },
        data: { isAvailable },
      });
      res.json({
        success: true,
        message: "Availability updated",
        data: updated,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: "Failed to update availability",
        error: error.message,
      });
    }
  }
);

// SOS Assignment (admin role)
// GET /api/admin/sos/unassigned
router.get(
  "/sos/unassigned",
  protect,
  authorize("ADMIN", "SUPER_ADMIN"),
  async (req, res) => {
    try {
      const sos = await prisma.sos_requests.findMany({
        where: { status: "NEW" },
        orderBy: [{ urgency: "desc" }, { createdAt: "asc" }],
        select: {
          id: true,
          text: true,
          category: true,
          urgency: true,
          location: true,
          createdAt: true,
        },
      });
      res.json({ success: true, data: sos });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: "Failed to fetch unassigned SOS",
        error: error.message,
      });
    }
  }
);

// GET /api/admin/volunteers/available?longitude=...&latitude=...
router.get(
  "/volunteers/available",
  protect,
  authorize("ADMIN", "SUPER_ADMIN"),
  coordinates(),
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ success: false, message: "Invalid coordinates", errors: errors.array() });
      }
      const { longitude, latitude } = req.query;
      const volunteers = await prisma.$queryRaw`
        SELECT id, "fullName", email, location[0] AS longitude, location[1] AS latitude,
          ST_Distance(location_geography, ${geographyPoint(longitude, latitude)}) AS distance_meters
        FROM users
        WHERE role = 'VOLUNTEER' AND "isVerified" AND "isAvailable"
          AND location_geography IS NOT NULL
        ORDER BY distance_meters, id
      `;
      res.json({ success: true, data: volunteers });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: "Failed to fetch available volunteers",
      });
    }
  }
);

// POST /api/admin/assign
router.post(
  "/assign",
  protect,
  authorize("ADMIN", "SUPER_ADMIN"),
  [body("sosId").isInt(), body("volunteerId").isInt()],
  async (req, res) => {
    try {
      const { sosId, volunteerId } = req.body;
      // Update SOS record
      const updated = await prisma.sos_requests.update({
        where: { id: sosId },
        data: { status: "ASSIGNED", assignedToId: volunteerId },
      });
      res.json({
        success: true,
        message: "SOS assigned to volunteer",
        data: updated,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: "Failed to assign SOS",
        error: error.message,
      });
    }
  }
);

// POST /api/admin/notify-responders
router.post(
  "/notify-responders",
  protect,
  authorize("ADMIN", "SUPER_ADMIN"),
  [body("sosId").isInt({ min: 1, max: 2147483647 }).bail().toInt().withMessage("Valid SOS ID is required")],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: errors.array(),
        });
      }

      const { sosId } = req.body;

      // Fetch SOS location
      const sosRequest = await prisma.$queryRaw`
        SELECT id
        FROM sos_requests 
        WHERE id = ${sosId} AND status = 'NEW'
      `;

      if (!sosRequest || sosRequest.length === 0) {
        return res.status(404).json({
          success: false,
          message: "SOS request not found or already processed",
        });
      }

      const volunteers = await prisma.$queryRaw`
        SELECT u.id, u."fullName",
          ST_Distance(u.location_geography, s.location_geography) AS "distanceMeters"
        FROM sos_requests s CROSS JOIN users u
        WHERE s.id = ${sosId} AND s.status = 'NEW'
          AND u.role IN ('VOLUNTEER', 'DEPARTMENT') AND u."isVerified" AND u."isAvailable"
          AND ST_DWithin(u.location_geography, s.location_geography, 10000)
        ORDER BY "distanceMeters", u.id
        LIMIT 20
      `;

      // Candidate discovery is available, but the legacy socket rooms do not verify recipient identity.
      res.json({
        success: true,
        message: "Responder candidates found. Notification delivery is disabled.",
        data: {
          sosId,
          notifiedVolunteers: 0,
          deliveryEnabled: false,
          volunteers: volunteers.map(({ id, fullName, distanceMeters }) => ({
            id,
            name: fullName,
            distance: `${(distanceMeters / 1000).toFixed(1)}km`,
            distanceMeters,
          })),
        },
      });
    } catch (error) {
      console.error("Notify responders error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to notify responders",
        error:
          process.env.NODE_ENV === "development"
            ? error.message
            : "Internal server error",
      });
    }
  }
);

module.exports = router;
