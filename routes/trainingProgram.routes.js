import express from "express";
import {
  createTrainingProgram,
  getAllTrainingPrograms,
  getSingleTrainingProgram,
  updateTrainingProgram,
  toggleTrainingProgramStatus,
  deleteTrainingProgram,
} from "../controllers/trainingProgram.controller.js";
import verifyAdminToken from "../middleware/verifyAdminToken.js";
import upload from "../middleware/multer.js";

const trainingProgramRoutes = express.Router();

// Public routes (App)
trainingProgramRoutes.get("/get", getAllTrainingPrograms);
trainingProgramRoutes.get("/get/:id", getSingleTrainingProgram);

// Admin routes (Dashboard)
trainingProgramRoutes.post(
  "/create",
  verifyAdminToken,
  upload.single("image"),
  createTrainingProgram
);
trainingProgramRoutes.put(
  "/update/:id",
  verifyAdminToken,
  upload.single("image"),
  updateTrainingProgram
);
trainingProgramRoutes.patch(
  "/toggle-status/:id",
  verifyAdminToken,
  toggleTrainingProgramStatus
);
trainingProgramRoutes.delete(
  "/delete/:id",
  verifyAdminToken,
  deleteTrainingProgram
);

export default trainingProgramRoutes;
