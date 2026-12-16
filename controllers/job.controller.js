import fs from "fs";
import Job from "../models/job.model.js";
import JobEnrollment from "../models/jobEnrollment.model.js";
import jwt from "jsonwebtoken";
import Admin from "../models/admin.model.js";
import admin from "../config/firebase.js";
import User from "../models/user.model.js";
import JobApplication from "../models/jobApplication.model.js";
import {
  isSubscriptionEntryActive,
  syncUserSubscriptionsWithPurchases
} from "../utils/subscriptionStatus.js";

const getJobBannerFile = (req) =>
  req.file || req.files?.image?.[0] || req.files?.bannerImage?.[0] || null;

const buildJobBannerPayload = (req) => {
  const file = getJobBannerFile(req);
  if (!file) return null;
  const baseUrl = process.env.BASE_URL || `${req.protocol}://${req.get("host")}`;
  const localUrl = `${baseUrl}/uploads/jobs/${file.filename}`;
  return {
    url: localUrl,
    localUrl,
    public_id: file.path
  };
};

const safeDeleteLocalFile = (filePath) => {
  if (filePath && fs.existsSync(filePath)) {
    try {
      fs.unlinkSync(filePath);
    } catch (_) {}
  }
};

/* ================= CREATE JOB ================= */
export const createJob = async (req, res) => {
  try {
    const {
      jobTitle,
      jobCategory,
      location,
      salaryPackage,
      requiredExperience,
      workType,
      numberOfOpenings,
      requiredSkills,
      jobDescription,
      companyName,
      contactEmail,
      fullAddress,
      companyMobile,
      companyWebsite,
      jobStatus,
      price,
      priceType
    } = req.body;

    // Required fields check
    if (
      !jobTitle ||
      !jobCategory ||
      !location ||
      !salaryPackage ||
      !requiredExperience ||
      !workType ||
      !numberOfOpenings ||
      !jobDescription ||
      !companyName ||
      !contactEmail ||
      !fullAddress
    ) {
      return res.status(400).json({ message: "All required fields must be filled" });
    }

    // skills: "flutter, dart, python" => ["flutter","dart","python"]
    let skillsArray = [];
    if (requiredSkills) {
      if (Array.isArray(requiredSkills)) {
        skillsArray = requiredSkills;
      } else {
        skillsArray = requiredSkills.split(",").map((s) => s.trim());
      }
    }

    const bannerImage = buildJobBannerPayload(req) || { url: "", localUrl: "", public_id: "" };

    const job = await Job.create({
      jobTitle,
      jobCategory,
      location,
      salaryPackage,
      requiredExperience,
      workType,
      numberOfOpenings,
      requiredSkills: skillsArray,
      jobDescription,
      companyName,
      contactEmail,
      fullAddress,
      companyMobile,
      companyWebsite,
      jobStatus,
      price: Number(price) || 0,
      priceType: priceType || "free",
      bannerImage
    });

    // 🚀 Send Broadcast Notification
    try {
      const users = await User.find({ fcmToken: { $exists: true, $ne: null } });
      if (users.length > 0) {
        const tokens = users.map(u => u.fcmToken);
        const message = {
          notification: {
            title: "New Job Alert! 💼",
            body: `${jobTitle} at ${companyName}. Apply now!`,
          },
          data: {
            actionLink: "/jobs"
          },
          tokens: tokens,
        };
        await admin.messaging().sendEachForMulticast(message);
      }
    } catch (notifErr) {
      console.error("Failed to send job launch notification:", notifErr);
    }

    res.status(201).json({
      success: true,
      message: "Job created successfully",
      data: job
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

/* ================= UPDATE JOB ================= */
export const updateJob = async (req, res) => {
  try {
    const { id } = req.params;

    const job = await Job.findById(id);
    if (!job) {
      return res.status(404).json({ message: "Job not found" });
    }

    const {
      jobTitle,
      jobCategory,
      location,
      salaryPackage,
      requiredExperience,
      workType,
      numberOfOpenings,
      requiredSkills,
      jobDescription,
      companyName,
      contactEmail,
      fullAddress,
      companyMobile,
      companyWebsite,
      jobStatus,
      price,
      priceType,
      removeBanner
    } = req.body;

    if (jobTitle !== undefined) job.jobTitle = jobTitle;
    if (jobCategory !== undefined) job.jobCategory = jobCategory;
    if (location !== undefined) job.location = location;
    if (salaryPackage !== undefined) job.salaryPackage = salaryPackage;
    if (requiredExperience !== undefined) job.requiredExperience = requiredExperience;
    if (workType !== undefined) job.workType = workType;
    if (numberOfOpenings !== undefined) job.numberOfOpenings = numberOfOpenings;
    if (jobDescription !== undefined) job.jobDescription = jobDescription;
    if (companyName !== undefined) job.companyName = companyName;
    if (contactEmail !== undefined) job.contactEmail = contactEmail;
    if (fullAddress !== undefined) job.fullAddress = fullAddress;
    if (companyMobile !== undefined) job.companyMobile = companyMobile;
    if (companyWebsite !== undefined) job.companyWebsite = companyWebsite;
    if (jobStatus !== undefined) job.jobStatus = jobStatus;
    if (price !== undefined) job.price = price;
    if (priceType !== undefined) job.priceType = priceType;

    const newBanner = buildJobBannerPayload(req);
    if (newBanner) {
      safeDeleteLocalFile(job.bannerImage?.public_id);
      job.bannerImage = newBanner;
    } else if (removeBanner === "true" || removeBanner === true) {
      safeDeleteLocalFile(job.bannerImage?.public_id);
      job.bannerImage = { url: "", localUrl: "", public_id: "" };
    }

    if (requiredSkills !== undefined) {
      if (Array.isArray(requiredSkills)) {
        job.requiredSkills = requiredSkills;
      } else {
        job.requiredSkills = requiredSkills.split(",").map((s) => s.trim());
      }
    }

    await job.save();

    res.json({
      success: true,
      message: "Job updated successfully",
      data: job
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

/* ================= DELETE JOB ================= */
export const deleteJob = async (req, res) => {
  try {
    const { id } = req.params;

    const job = await Job.findById(id);
    if (!job) {
      return res.status(404).json({ message: "Job not found" });
    }

    safeDeleteLocalFile(job.bannerImage?.public_id);
    await job.deleteOne();

    res.json({ success: true, message: "Job deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

/* ================= GET SINGLE JOB ================= */
export const getSingleJob = async (req, res) => {
  try {
    const { id } = req.params;

    const job = await Job.findById(id);
    if (!job) {
      return res.status(404).json({ message: "Job not found" });
    }

    // Check if job is unlocked for this user
    let isUnlocked = false;

    // 1. Check for Admin token first
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        // Check if it's an admin token by searching for the admin ID
        // Admin tokens usually store the id in the payload (based on admin.controller.js generateToken)
        const isAdmin = await Admin.exists({ _id: decoded.id });
        if (isAdmin) isUnlocked = true;
      } catch (err) {
        // Not a valid admin token or expired, ignore
      }
    }

    // 2. If not admin, check if regular user is enrolled
    if (!isUnlocked && req.user) {
      isUnlocked = await JobEnrollment.exists({ user: req.user._id, job: id });
    }

    // 3. If job is free, it's considered unlocked
    if (job.priceType === "free") isUnlocked = true;

    let hasApplied = false;
    if (req.user) {
      const applicationExists = await JobApplication.exists({ userId: req.user._id, jobId: id });
      hasApplied = !!applicationExists;
    }

    if (!isUnlocked) {
      return res.json({
        success: true,
        data: {
          _id: job._id,
          jobTitle: job.jobTitle,
          companyName: job.companyName,
          jobCategory: job.jobCategory,
          location: job.location,
          salaryPackage: job.salaryPackage,
          requiredExperience: job.requiredExperience,
          workType: job.workType,
          jobStatus: job.jobStatus,
          price: job.price,
          priceType: job.priceType,
          numberOfOpenings: job.numberOfOpenings,
          locked: true,
          hasApplied: hasApplied
        }
      });
    }

    res.json({ success: true, data: { ...job.toObject(), locked: false, hasApplied: hasApplied } });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

/* ================= GET ALL JOBS (SEARCH + FILTER + PAGINATION) ================= */
export const getAllJobs = async (req, res) => {
  try {
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    const { search, location, workType, experience, status } = req.query;

    let filter = {};

    // Search by title or company
    if (search) {
      filter.$or = [
        { jobTitle: { $regex: search, $options: "i" } },
        { companyName: { $regex: search, $options: "i" } }
      ];
    }

    if (location) {
      filter.location = { $regex: location, $options: "i" };
    }

    if (workType && workType !== "All") {
      filter.workType = workType;
    }

    if (experience && experience !== "All") {
      filter.requiredExperience = experience;
    }

    if (status && status !== "All") {
      filter.jobStatus = status;
    }

    const total = await Job.countDocuments(filter);

    const jobs = await Job.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    // Get auth status for locking logic
    let isAdminRequest = false;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        isAdminRequest = await Admin.exists({ _id: decoded.id });
      } catch (err) { }
    }

    const jobsWithLockStatus = await Promise.all(
      jobs.map(async (job) => {
        let isUnlocked = isAdminRequest;

        if (!isUnlocked && req.user) {
          isUnlocked = await JobEnrollment.exists({ user: req.user._id, job: job._id });
        }
        if (job.priceType === "free") isUnlocked = true;

        if (!isUnlocked) {
          return {
            _id: job._id,
            jobTitle: job.jobTitle,
            companyName: job.companyName,
            jobCategory: job.jobCategory,
            location: job.location,
            salaryPackage: job.salaryPackage,
            requiredExperience: job.requiredExperience,
            workType: job.workType,
            jobStatus: job.jobStatus,
            price: job.price,
            priceType: job.priceType,
            numberOfOpenings: job.numberOfOpenings,
            locked: true
          };
        }
        return { ...job.toObject(), locked: false };
      })
    );

    res.json({
      success: true,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      data: jobsWithLockStatus
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

/* ================= TOGGLE JOB STATUS ================= */
export const toggleJobStatus = async (req, res) => {
  try {
    const { id } = req.params;

    const job = await Job.findById(id);
    if (!job) {
      return res.status(404).json({ message: "Job not found" });
    }

    // toggle status
    job.jobStatus = job.jobStatus === "Active" ? "Disabled" : "Active";

    await job.save();

    res.json({
      success: true,
      message: `Job status updated to ${job.jobStatus}`,
      data: {
        _id: job._id,
        jobStatus: job.jobStatus
      }
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

/* ================= GET SINGLE JOB (V3 - WITH CompanyIsHide) ================= */
export const getSingleJobV3 = async (req, res) => {
  try {
    const { id } = req.params;

    const job = await Job.findById(id);
    if (!job) {
      return res.status(404).json({ message: "Job not found" });
    }

    // Check if job is unlocked for this user
    let isUnlocked = false;

    // 1. Check for Admin token first
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const isAdmin = await Admin.exists({ _id: decoded.id });
        if (isAdmin) isUnlocked = true;
      } catch (err) { }
    }

    // 2. If not admin, check if regular user is enrolled
    if (!isUnlocked && req.user) {
      isUnlocked = await JobEnrollment.exists({ user: req.user._id, job: id });
    }

    const jobObj = job.toObject();

    let totalAllowedFreeJobs = 0;
    if (req.user && req.user.purchaseSubscriptions) {
      // Need to populate subscription first, or since it's already fetched we can do it via a separate query
      // Better yet, just find the user properly populated
      const populatedUser = await User.findById(req.user._id).populate('purchaseSubscriptions.subscription');
      if (populatedUser && populatedUser.purchaseSubscriptions) {
        const now = new Date();
        for (const subRecord of populatedUser.purchaseSubscriptions) {
          if (subRecord.endDate > now && subRecord.startDate <= now) {
            if (subRecord.subscription && subRecord.subscription.freeJobs) {
              totalAllowedFreeJobs += subRecord.subscription.freeJobs;
            }
          }
        }
      }
    }

    if (!isUnlocked) {
      // 🔥 Hide sensitive details
      delete jobObj.companyMobile;
      delete jobObj.companyWebsite;
      delete jobObj.contactEmail;
      delete jobObj.fullAddress;

      return res.json({
        success: true,
        data: {
          ...jobObj,
          CompanyIsHide: true,
          locked: true
        },
        userFreeJobUnlocksUsed: req.user ? req.user.freeJobUnlocksUsed : 0,
        userTotalFreeJobsAllowed: totalAllowedFreeJobs
      });
    }

    res.json({
      success: true,
      data: {
        ...jobObj,
        CompanyIsHide: false,
        locked: false
      },
      userFreeJobUnlocksUsed: req.user ? req.user.freeJobUnlocksUsed : 0,
      userTotalFreeJobsAllowed: totalAllowedFreeJobs
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

/* ================= GET ALL JOBS (V3 - WITH CompanyIsHide) ================= */
export const getAllJobsV3 = async (req, res) => {
  try {
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    const {
      search,
      jobCategory,
      location,
      requiredExperience,
      workType,
      jobStatus,
      priceType,
      minPrice,
      maxPrice
    } = req.query;

    let filter = {};

    // 1. Global Search (across title, company, category, location, and description)
    if (search) {
      filter.$or = [
        { jobTitle: { $regex: search, $options: "i" } },
        { companyName: { $regex: search, $options: "i" } },
        { jobCategory: { $regex: search, $options: "i" } },
        { location: { $regex: search, $options: "i" } },
        { jobDescription: { $regex: search, $options: "i" } },
        { requiredSkills: { $in: [new RegExp(search, "i")] } }
      ];
    }

    // 2. Specific Filters
    if (jobCategory && jobCategory !== "All") {
      filter.jobCategory = { $regex: jobCategory, $options: "i" };
    }
    if (location && location !== "All") {
      filter.location = { $regex: location, $options: "i" };
    }
    if (requiredExperience && requiredExperience !== "All") {
      filter.requiredExperience = requiredExperience;
    }
    if (workType && workType !== "All") {
      filter.workType = workType;
    }
    if (jobStatus && jobStatus !== "All") {
      filter.jobStatus = jobStatus;
    }
    if (priceType && priceType !== "All") {
      filter.priceType = priceType;
    }

    // 3. Price Range Filter
    if (minPrice !== undefined || maxPrice !== undefined) {
      filter.price = {};
      if (minPrice !== undefined) filter.price.$gte = Number(minPrice);
      if (maxPrice !== undefined) filter.price.$lte = Number(maxPrice);
    }

    const total = await Job.countDocuments(filter);
    const jobs = await Job.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit);

    let isAdminRequest = false;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        isAdminRequest = await Admin.exists({ _id: decoded.id });
      } catch (err) { }
    }

    const jobsWithStatus = await Promise.all(
      jobs.map(async (job) => {
        let isUnlocked = isAdminRequest;

        if (!isUnlocked && req.user) {
          isUnlocked = await JobEnrollment.exists({ user: req.user._id, job: job._id });
        }

        const jobObj = job.toObject();

        if (!isUnlocked) {
          // 🔥 Hide sensitive details
          delete jobObj.companyMobile;
          delete jobObj.companyWebsite;
          delete jobObj.contactEmail;
          delete jobObj.fullAddress;

          return {
            ...jobObj,
            CompanyIsHide: true,
            locked: true
          };
        }

        return {
          ...jobObj,
          CompanyIsHide: false,
          locked: false
        };
      })
    );

    let totalAllowedFreeJobs = 0;
    if (req.user && req.user.purchaseSubscriptions) {
      const populatedUser = await User.findById(req.user._id).populate('purchaseSubscriptions.subscription');
      if (populatedUser && populatedUser.purchaseSubscriptions) {
        await syncUserSubscriptionsWithPurchases(populatedUser, req.user._id);
        const now = new Date();
        for (const subRecord of populatedUser.purchaseSubscriptions) {
          if (isSubscriptionEntryActive(subRecord, now) && subRecord.startDate <= now) {
            if (subRecord.subscription && subRecord.subscription.freeJobs) {
              totalAllowedFreeJobs += subRecord.subscription.freeJobs;
            }
          }
        }
      }
    }

    res.json({
      success: true,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      data: jobsWithStatus,
      userFreeJobUnlocksUsed: req.user ? req.user.freeJobUnlocksUsed : 0,
      userTotalFreeJobsAllowed: totalAllowedFreeJobs
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};
