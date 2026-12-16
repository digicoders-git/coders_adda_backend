import express from "express";
import {
  createJob,
  updateJob,
  deleteJob,
  getSingleJob,
  getAllJobs,
  toggleJobStatus
} from "../controllers/job.controller.js";
import upload from "../middleware/multer.js";

const jobRoute = express.Router();
const jobBannerUpload = upload.fields([
  { name: "image", maxCount: 1 },
  { name: "bannerImage", maxCount: 1 }
]);

jobRoute.post("/create", jobBannerUpload, createJob);
jobRoute.get("/get", getAllJobs);
jobRoute.get("/get/:id", getSingleJob);
jobRoute.put("/update/:id", jobBannerUpload, updateJob);
jobRoute.delete("/delete/:id", deleteJob);
jobRoute.patch("/toggle-status/:id", toggleJobStatus);

export default jobRoute;
