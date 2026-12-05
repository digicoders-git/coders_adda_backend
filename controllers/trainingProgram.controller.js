import TrainingProgram from "../models/trainingProgram.model.js";
import TrainingType from "../models/trainingType.model.js";
import fs from "fs";

const buildImagePayload = (req) => {
  if (!req.file) return undefined;
  const baseUrl = process.env.BASE_URL || `${req.protocol}://${req.get("host")}`;
  const localUrl = `${baseUrl}/uploads/training_programs/${req.file.filename}`;
  return {
    url: localUrl,
    localUrl,
    public_id: req.file.path,
  };
};

const parseTechnologies = (raw) => {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter(Boolean);
      }
    } catch (_) {
      // Fall back to comma-separated parsing
    }
    return raw.split(",").map((s) => s.trim()).filter(Boolean);
  }
  return [];
};

const parseBool = (val, fallback = true) => {
  if (val === undefined || val === null || val === "") return fallback;
  if (typeof val === "boolean") return val;
  return String(val).toLowerCase() === "true";
};

/* ================= CREATE TRAINING PROGRAM ================= */
export const createTrainingProgram = async (req, res) => {
  try {
    const {
      title,
      trainingType,
      type,
      typeName,
      description,
      duration,
      location,
      price,
      startDate,
      endDate,
      technologies,
      isFeatured,
      isActive,
      displayOrder,
    } = req.body;

    if (!title || !description || !duration) {
      return res.status(400).json({
        success: false,
        message: "Title, description, and duration are required",
      });
    }

    let resolvedTrainingTypeId = null;
    let resolvedType = (type || "custom").trim();
    let resolvedTypeName = (typeName || "").trim();

    if (trainingType) {
      const foundType = await TrainingType.findById(trainingType);
      if (!foundType) {
        return res.status(400).json({
          success: false,
          message: "Selected training type not found",
        });
      }
      resolvedTrainingTypeId = foundType._id;
      resolvedType = foundType.slug || foundType.name;
      resolvedTypeName = foundType.name;
    }

    const image = buildImagePayload(req) || {};

    const program = await TrainingProgram.create({
      title,
      trainingType: resolvedTrainingTypeId,
      type: resolvedType,
      typeName: resolvedTypeName,
      description,
      duration,
      location: location || "Online & Offline",
      price: price || "",
      startDate: startDate || "",
      endDate: endDate || "",
      image,
      technologies: parseTechnologies(technologies),
      isFeatured: parseBool(isFeatured, false),
      isActive: parseBool(isActive, true),
      displayOrder: Number(displayOrder) || 0,
    });

    const populated = await TrainingProgram.findById(program._id).populate(
      "trainingType",
      "name slug isActive"
    );

    return res.status(201).json({
      success: true,
      message: "Training program created successfully",
      data: populated || program,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

/* ================= GET ALL TRAINING PROGRAMS ================= */
export const getAllTrainingPrograms = async (req, res) => {
  try {
    const { search, isActive, type, trainingType } = req.query;
    const filter = {};

    if (search) {
      filter.$or = [
        { title: { $regex: search, $options: "i" } },
        { description: { $regex: search, $options: "i" } },
        { duration: { $regex: search, $options: "i" } },
        { typeName: { $regex: search, $options: "i" } },
      ];
    }

    if (trainingType && trainingType !== "all") {
      filter.trainingType = trainingType;
    } else if (type && type !== "all") {
      filter.type = type;
    }

    if (isActive !== undefined && isActive !== "all" && isActive !== "") {
      filter.isActive = isActive === "true" || isActive === true;
    }

    const programs = await TrainingProgram.find(filter)
      .populate("trainingType", "name slug isActive")
      .sort({
        displayOrder: 1,
        createdAt: -1,
      });

    return res.status(200).json({
      success: true,
      total: programs.length,
      data: programs,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

/* ================= GET SINGLE TRAINING PROGRAM ================= */
export const getSingleTrainingProgram = async (req, res) => {
  try {
    const program = await TrainingProgram.findById(req.params.id).populate(
      "trainingType",
      "name slug isActive"
    );
    if (!program) {
      return res.status(404).json({
        success: false,
        message: "Training program not found",
      });
    }
    return res.status(200).json({
      success: true,
      data: program,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

/* ================= UPDATE TRAINING PROGRAM ================= */
export const updateTrainingProgram = async (req, res) => {
  try {
    const program = await TrainingProgram.findById(req.params.id);
    if (!program) {
      return res.status(404).json({
        success: false,
        message: "Training program not found",
      });
    }

    const {
      title,
      trainingType,
      type,
      typeName,
      description,
      duration,
      location,
      price,
      startDate,
      endDate,
      technologies,
      isFeatured,
      isActive,
      displayOrder,
    } = req.body;

    if (title !== undefined) program.title = title;
    if (trainingType !== undefined) {
      if (trainingType) {
        const foundType = await TrainingType.findById(trainingType);
        if (!foundType) {
          return res.status(400).json({
            success: false,
            message: "Selected training type not found",
          });
        }
        program.trainingType = foundType._id;
        program.type = foundType.slug || foundType.name;
        program.typeName = foundType.name;
      } else {
        program.trainingType = null;
      }
    } else {
      if (type !== undefined) program.type = type;
      if (typeName !== undefined) program.typeName = typeName;
    }
    if (description !== undefined) program.description = description;
    if (duration !== undefined) program.duration = duration;
    if (location !== undefined) program.location = location;
    if (price !== undefined) program.price = price;
    if (startDate !== undefined) program.startDate = startDate;
    if (endDate !== undefined) program.endDate = endDate;
    if (technologies !== undefined) {
      program.technologies = parseTechnologies(technologies);
    }
    if (isFeatured !== undefined) {
      program.isFeatured = parseBool(isFeatured, program.isFeatured);
    }
    if (isActive !== undefined) {
      program.isActive = parseBool(isActive, program.isActive);
    }
    if (displayOrder !== undefined && displayOrder !== "") {
      program.displayOrder = Number(displayOrder) || 0;
    }

    if (req.file) {
      if (program.image?.public_id && fs.existsSync(program.image.public_id)) {
        try {
          fs.unlinkSync(program.image.public_id);
        } catch (_) {}
      }
      program.image = buildImagePayload(req);
    }

    await program.save();

    return res.status(200).json({
      success: true,
      message: "Training program updated successfully",
      data: program,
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
export const toggleTrainingProgramStatus = async (req, res) => {
  try {
    const program = await TrainingProgram.findById(req.params.id);
    if (!program) {
      return res.status(404).json({
        success: false,
        message: "Training program not found",
      });
    }

    program.isActive = !program.isActive;
    await program.save();

    return res.status(200).json({
      success: true,
      message: `Training program ${program.isActive ? "activated" : "deactivated"}`,
      data: program,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

/* ================= DELETE TRAINING PROGRAM ================= */
export const deleteTrainingProgram = async (req, res) => {
  try {
    const program = await TrainingProgram.findById(req.params.id);
    if (!program) {
      return res.status(404).json({
        success: false,
        message: "Training program not found",
      });
    }

    if (program.image?.public_id && fs.existsSync(program.image.public_id)) {
      try {
        fs.unlinkSync(program.image.public_id);
      } catch (_) {}
    }

    await TrainingProgram.findByIdAndDelete(req.params.id);

    return res.status(200).json({
      success: true,
      message: "Training program deleted successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};
