import express from "express";
import {
  createService,
  getAllServices,
  getSingleService,
  updateService,
  deleteService,
  toggleServiceStatus
} from "../controllers/service.controller.js";
import upload from "../middleware/multer.js";

const serviceRoutes = express.Router();

const serviceImageUpload = upload.fields([
  { name: "image", maxCount: 1 },
  { name: "icon", maxCount: 1 },
]);

serviceRoutes.post("/create", serviceImageUpload, createService);
serviceRoutes.get("/get", getAllServices);
serviceRoutes.get("/get/:id", getSingleService);
serviceRoutes.put("/update/:id", serviceImageUpload, updateService);
serviceRoutes.delete("/delete/:id", deleteService);
serviceRoutes.patch("/toggle-status/:id", toggleServiceStatus);

export default serviceRoutes;
