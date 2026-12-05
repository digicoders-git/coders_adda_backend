import express from "express";
import {
  createTrainingType,
  getAllTrainingTypes,
  updateTrainingType,
  toggleTrainingTypeStatus,
  deleteTrainingType,
} from "../controllers/trainingType.controller.js";
import verifyAdminToken from "../middleware/verifyAdminToken.js";

const trainingTypeRoutes = express.Router();

// Public / Dropdown
trainingTypeRoutes.get("/get", getAllTrainingTypes);

// Admin Protected
trainingTypeRoutes.post("/create", verifyAdminToken, createTrainingType);
trainingTypeRoutes.put("/update/:id", verifyAdminToken, updateTrainingType);
trainingTypeRoutes.patch("/toggle-status/:id", verifyAdminToken, toggleTrainingTypeStatus);
trainingTypeRoutes.delete("/delete/:id", verifyAdminToken, deleteTrainingType);

export default trainingTypeRoutes;
