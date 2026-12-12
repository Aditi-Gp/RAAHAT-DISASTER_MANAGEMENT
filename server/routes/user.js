const express = require("express");
const { body, query, validationResult } = require("express-validator");
const { Prisma, PrismaClient, Role } = require("@prisma/client");
const { protect, authorize } = require("../middleware/auth");

const { coordinates, radiusInMeters, geographyPoint } = require("../services/geography");

const router = express.Router();
const prisma = new PrismaClient();

// Validation rules
const locationValidation = [
  body("latitude")
    .custom(value => typeof value === "number" || typeof value === "string")
    .bail()
    .isFloat({ min: -90, max: 90 })
    .withMessage("Latitude must be a number between -90 and 90")
    .bail()
    .toFloat(),
  body("longitude")
    .custom(value => typeof value === "number" || typeof value === "string")
    .bail()
    .isFloat({ min: -180, max: 180 })
    .withMessage("Longitude must be a number between -180 and 180")
    .bail()
    .toFloat(),
];

const updateProfileValidation = [
  body("fullName")
    .optional()
    .isLength({ min: 2, max: 100 })
    .withMessage("Full name must be between 2-100 characters"),
  body("phone")
    .optional()
    .isMobilePhone()
    .withMessage("Please provide a valid phone number"),
  body("isAvailable")
    .optional()
    .isBoolean()
    .withMessage("isAvailable must be a boolean"),
  body("governmentIdUrl")
    .optional()
    .isURL()
    .withMessage("Government ID URL must be a valid URL"),
];

// @route   PUT /api/user/location
// @desc    Update user location (native PostgreSQL point)
// @access  Private (All logged-in users)
router.put("/location", protect, locationValidation, async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: "Validation failed",
        errors: errors.array(),
      });
    }

    const { latitude, longitude } = req.body;
    const userId = req.user.id;

    // Update user location using PostgreSQL native point type
    const updatedUser = await prisma.$queryRaw`
      UPDATE users 
      SET location = point(${longitude}, ${latitude}),
          "updatedAt" = NOW()
      WHERE id = ${userId}
      RETURNING id, email, "fullName", phone, role, "isVerified", "isAvailable", 
                location[0] as longitude, location[1] as latitude, "updatedAt"
    `;

    if (!updatedUser || updatedUser.length === 0) {
      return res.status(404).json({
        error: "User not found",
        message: "Unable to update user location",
      });
    }

    const user = updatedUser[0];

    res.json({
      success: true,
      message: "Location updated successfully",
      data: {
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          phone: user.phone,
          role: user.role,
          isVerified: user.isVerified,
          isAvailable: user.isAvailable,
          location: {
            latitude: user.latitude,
            longitude: user.longitude,
          },
          updatedAt: user.updatedAt,
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

// @route   GET /api/user/me
// @desc    Get current user profile
// @access  Private
router.get("/me", protect, async (req, res, next) => {
  try {
    // Get user with location coordinates using PostgreSQL native point syntax
    const userWithLocation = await prisma.$queryRaw`
      SELECT id, email, "fullName", phone, role, "isVerified", "isAvailable", 
             "governmentIdUrl", "createdAt", "updatedAt",
             location[0] as longitude, location[1] as latitude
      FROM users 
      WHERE id = ${req.user.id}
    `;

    if (!userWithLocation || userWithLocation.length === 0) {
      return res.status(404).json({
        error: "User not found",
        message: "User profile not found",
      });
    }

    const user = userWithLocation[0];

    // Get SOS counts
    const [sosRequests, assignedSos] = await Promise.all([
      prisma.sOS.count({ where: { createdById: req.user.id } }),
      prisma.sOS.count({ where: { assignedToId: req.user.id } }),
    ]);

    res.json({
      success: true,
      message: "Profile retrieved successfully",
      data: {
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          phone: user.phone,
          role: user.role,
          isVerified: user.isVerified,
          isAvailable: user.isAvailable,
          governmentIdUrl: user.governmentIdUrl,
          location:
            user.latitude !== null && user.longitude !== null
              ? {
                  latitude: user.latitude,
                  longitude: user.longitude,
                }
              : null,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
          stats: {
            sosRequests,
            assignedSos,
          },
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

// @route   PUT /api/user/me
// @desc    Update current user profile
// @access  Private
router.put("/me", protect, updateProfileValidation, async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: "Validation failed",
        errors: errors.array(),
      });
    }

    const { fullName, phone, isAvailable, governmentIdUrl } = req.body;

    const updateData = {};
    if (fullName !== undefined) updateData.fullName = fullName;
    if (phone !== undefined) updateData.phone = phone;
    if (isAvailable !== undefined) updateData.isAvailable = isAvailable;
    if (governmentIdUrl !== undefined)
      updateData.governmentIdUrl = governmentIdUrl;

    const user = await prisma.user.update({
      where: { id: req.user.id },
      data: updateData,
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        role: true,
        isVerified: true,
        isAvailable: true,
        governmentIdUrl: true,
        updatedAt: true,
      },
    });

    res.json({
      success: true,
      message: "Profile updated successfully",
      data: { user },
    });
  } catch (error) {
    next(error);
  }
});

// @route   GET /api/user/nearby
// @desc    Get nearby users within a radius
// @access  Private
router.get(
  "/nearby",
  protect,
  authorize("ADMIN", "SUPER_ADMIN", "DEPARTMENT", "VOLUNTEER"),
  [
    ...coordinates(),
    radiusInMeters(),
    query("roles").optional().isString().bail()
      .custom(value => value.split(",").every(role => Object.hasOwn(Role, role)))
      .withMessage("Invalid role filter"),
  ],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, message: "Validation failed", errors: errors.array() });
    }

    try {
      const { latitude, longitude, radius = 5000, roles } = req.query;
      const roleList = roles?.split(",");
      const roleFilter = roleList
        ? Prisma.sql`AND role IN (${Prisma.join(roleList.map(role => Prisma.sql`${role}::"Role"`))})`
        : Prisma.empty;
      const nearbyUsers = await prisma.$queryRaw`
        SELECT id, email, "fullName", phone, role, "isVerified", "isAvailable",
          location[0] AS longitude, location[1] AS latitude,
          ST_Distance(location_geography, search.center) AS "distanceMeters"
        FROM users
        CROSS JOIN (SELECT ${geographyPoint(longitude, latitude)} AS center) search
        WHERE id <> ${req.user.id}
          AND "isAvailable" AND "isVerified"
          AND ST_DWithin(location_geography, search.center, ${Number(radius)})
          ${roleFilter}
        ORDER BY "distanceMeters", id
        LIMIT 50
      `;
      res.json({
        success: true,
        message: `Found ${nearbyUsers.length} users within ${radius}m`,
        data: {
          users: nearbyUsers.map(({ latitude, longitude, distanceMeters, ...user }) => ({
            ...user,
            location: { latitude, longitude },
            distance: Math.round(distanceMeters),
            distanceMeters,
          })),
          params: {
            center: { latitude: Number(latitude), longitude: Number(longitude) },
            radius: Number(radius),
            roles: roleList || "all",
          },
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;
