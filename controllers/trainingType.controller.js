import TrainingType from "../models/trainingType.model.js";
import TrainingProgram from "../models/trainingProgram.model.js";

const buildSlug = (name) =>
  String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || `type_${Date.now()}`;

/* ================= CREATE TRAINING TYPE ================= */
export const createTrainingType = async (req, res) => {
  try {
    const { name, description, isActive, displayOrder } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({
        success: false,
        message: "Training type name is required",
      });
    }

    const cleanName = String(name).trim();
    const slug = buildSlug(cleanName);

    const existing = await TrainingType.findOne({
      $or: [
        { name: { $regex: `^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        { slug },
      ],
    });

    if (existing) {
      return res.status(400).json({
        success: false,
        message: "Training type already exists",
      });
    }

    const trainingType = await TrainingType.create({
      name: cleanName,
      slug,
      description: (description || "").trim(),
      isActive: isActive !== undefined ? Boolean(isActive) : true,
      displayOrder: Number(displayOrder) || 0,
    });

    return res.status(201).json({
      success: true,
      message: "Training type created successfully",
      data: trainingType,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

/* ================= GET ALL TRAINING TYPES ================= */
export const getAllTrainingTypes = async (req, res) => {
  try {
    const { search, isActive } = req.query;
    const filter = {};

    if (search) {
      filter.name = { $regex: search, $options: "i" };
    }

    if (isActive !== undefined && isActive !== "all" && isActive !== "") {
      filter.isActive = isActive === "true" || isActive === true;
    }

    const types = await TrainingType.find(filter).sort({ displayOrder: 1, createdAt: 1 });

    return res.status(200).json({
      success: true,
      total: types.length,
      data: types,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

/* ================= UPDATE TRAINING TYPE ================= */
export const updateTrainingType = async (req, res) => {
  try {
    const { name, description, isActive, displayOrder } = req.body;
    const trainingType = await TrainingType.findById(req.params.id);

    if (!trainingType) {
      return res.status(404).json({
        success: false,
        message: "Training type not found",
      });
    }

    if (name !== undefined && String(name).trim()) {
      const cleanName = String(name).trim();
      const newSlug = buildSlug(cleanName);
      const duplicate = await TrainingType.findOne({
        _id: { $ne: trainingType._id },
        $or: [
          { slug: newSlug },
          { name: { $regex: `^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) {
        return res.status(400).json({
          success: false,
          message: "Another training type with this name already exists",
        });
      }
      trainingType.name = cleanName;
      trainingType.slug = newSlug;
    }

    if (description !== undefined) {
      trainingType.description = String(description).trim();
    }

    if (isActive !== undefined) {
      trainingType.isActive = Boolean(isActive);
    }

    if (displayOrder !== undefined) {
      trainingType.displayOrder = Number(displayOrder) || 0;
    }

    await trainingType.save();

    await TrainingProgram.updateMany(
      { trainingType: trainingType._id },
      { $set: { type: trainingType.slug, typeName: trainingType.name } }
    );

    return res.status(200).json({
      success: true,
      message: "Training type updated successfully",
      data: trainingType,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

/* ================= TOGGLE STATUS ================= */
export const toggleTrainingTypeStatus = async (req, res) => {
  try {
    const trainingType = await TrainingType.findById(req.params.id);
    if (!trainingType) {
      return res.status(404).json({
        success: false,
        message: "Training type not found",
      });
    }

    trainingType.isActive = !trainingType.isActive;
    await trainingType.save();

    return res.status(200).json({
      success: true,
      message: `Training type ${trainingType.isActive ? "activated" : "deactivated"}`,
      data: trainingType,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

/* ================= DELETE TRAINING TYPE ================= */
export const deleteTrainingType = async (req, res) => {
  try {
    const deleted = await TrainingType.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: "Training type not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Training type deleted successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};
