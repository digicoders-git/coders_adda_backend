import JobApplication from "../models/jobApplication.model.js";
import Job from "../models/job.model.js";
import User from "../models/user.model.js";
import Admin from "../models/admin.model.js";
import JobEnrollment from "../models/jobEnrollment.model.js";
import admin from "../config/firebase.js";
import {
  isSubscriptionEntryActive,
  syncUserSubscriptionsWithPurchases
} from "../utils/subscriptionStatus.js";

// Utility function to generate unique Application ID
const generateApplicationId = () => {
  return 'APP-' + Date.now().toString().slice(-6) + Math.floor(1000 + Math.random() * 9000);
};

// Parse DOB from DD/MM/YYYY, DD-MM-YYYY, or ISO/YYYY-MM-DD safely
const parseDob = (dobInput) => {
  if (!dobInput) return { value: undefined, invalid: false };
  const raw = String(dobInput).trim();
  if (!raw) return { value: undefined, invalid: false };

  const ddmmyyyy = raw.match(/^(\d{2})[\/-](\d{2})[\/-](\d{4})$/);
  if (ddmmyyyy) {
    const day = Number(ddmmyyyy[1]);
    const month = Number(ddmmyyyy[2]);
    const year = Number(ddmmyyyy[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    const isValid =
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day;
    return isValid ? { value: date, invalid: false } : { value: undefined, invalid: true };
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return { value: undefined, invalid: true };
  }
  return { value: parsed, invalid: false };
};

/* ================= APPLY FOR JOB ================= */
export const applyForJob = async (req, res) => {
  try {
    const {
      jobId, fullName, email, mobile, city, state, dob, gender,
      currentJobTitle, experience, totalExperience, currentCompany, currentSalary, expectedSalary, noticePeriod,
      qualification, college, passingYear, percentage, skills,
      linkedIn, gitHub, portfolio, preferredLocation, workType, relocate, coverLetter
    } = req.body;

    const userId = req.user._id;

    // 1. Check if Job exists
    const job = await Job.findById(jobId);
    if (!job) {
      return res.status(404).json({ success: false, message: "Job not found" });
    }

    // 2. Prevent duplicate application
    const existingApplication = await JobApplication.findOne({ jobId, userId });
    if (existingApplication) {
      return res.status(400).json({ success: false, message: "You have already applied for this job." });
    }

    // 3. Handle Resume File Upload
    if (!req.file) {
      return res.status(400).json({ success: false, message: "Resume is required (PDF/DOC/DOCX)." });
    }
    const resumeURL = `/uploads/job_applications/resumes/${req.file.filename}`;

    // Handle Skills array parsing
    let parsedSkills = [];
    if (skills) {
      if (Array.isArray(skills)) {
        parsedSkills = skills;
      } else if (typeof skills === 'string') {
        try {
          parsedSkills = JSON.parse(skills);
        } catch (e) {
          parsedSkills = skills.split(",").map(s => s.trim());
        }
      }
    }

    // 4. Job Access & Limit Deduction Check
    const user = await User.findById(userId).populate('purchaseSubscriptions.subscription');
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }
    const isFreeJob = job.priceType === 'free';
    
    // Safely check if jobId exists in user's purchaseJobs or JobEnrollment
    const hasPurchasedDirectly = Boolean(
      (user.purchaseJobs && user.purchaseJobs.some(id => id.toString() === jobId.toString())) ||
      (await JobEnrollment.exists({ user: userId, job: jobId }))
    );
    
    // Calculate allowed free jobs from active subscriptions
    await syncUserSubscriptionsWithPurchases(user, userId);
    let totalAllowedFreeJobs = 0;
    const now = new Date();
    (user.purchaseSubscriptions || []).forEach(sub => {
      if (isSubscriptionEntryActive(sub, now)) {
        totalAllowedFreeJobs += (sub.subscription.freeJobs || 0);
      }
    });

    let usedFreeCredit = false;

    if (!isFreeJob && !hasPurchasedDirectly) {
      // User hasn't bought it directly, check if they have subscription credits
      if (totalAllowedFreeJobs > 0) {
        if ((user.freeJobUnlocksUsed || 0) >= totalAllowedFreeJobs) {
           return res.status(403).json({ success: false, message: "You have exhausted your free job applies. Please upgrade your plan." });
        }
        // Will deduct credit
        usedFreeCredit = true;
      } else {
        return res.status(403).json({ success: false, message: "You need to unlock this job or buy a subscription to apply." });
      }
    }

    const parsedDob = parseDob(dob);
    if (parsedDob.invalid) {
      return res.status(400).json({
        success: false,
        message: "Invalid Date of Birth. Please use DD/MM/YYYY format.",
      });
    }

    // 5. Create Application
    const applicationId = generateApplicationId();
    const newApplication = await JobApplication.create({
      applicationId,
      jobId,
      userId,
      fullName,
      email,
      mobile,
      city,
      state,
      dob: parsedDob.value,
      gender: gender || undefined,
      currentJobTitle,
      experience: experience || undefined,
      totalExperience,
      currentCompany,
      currentSalary,
      expectedSalary,
      noticePeriod,
      qualification,
      college,
      passingYear,
      percentage,
      skills: parsedSkills,
      resumeURL,
      linkedIn,
      gitHub,
      portfolio,
      preferredLocation,
      workType: workType || undefined,
      relocate: relocate || undefined,
      coverLetter,
      status: "Applied",
      statusTimeline: [
        { status: "Applied", message: "Application submitted successfully." }
      ]
    });

    // 6. Deduct Free Credit (if used) & Save JobEnrollment
    if (usedFreeCredit) {
      user.freeJobUnlocksUsed = (user.freeJobUnlocksUsed || 0) + 1;
      await user.save();
    }

    // Always create a JobEnrollment so Admin Panel stats (which rely on JobEnrollments) show them as applied.
    await JobEnrollment.findOneAndUpdate(
      { user: user._id, job: jobId },
      { user: user._id, job: jobId },
      { upsert: true, new: true }
    );

    // 5. Notifications
    // Notify User
    if (req.user.fcmToken) {
      try {
        await admin.messaging().send({
          token: req.user.fcmToken,
          notification: {
            title: "Application Submitted! 🎉",
            body: `You have successfully applied for ${job.jobTitle} at ${job.companyName}.`
          }
        });
      } catch (err) {
        console.error("User Push Notification Error:", err);
      }
    }

    // Notify Admins
    try {
      const admins = await Admin.find({ fcmToken: { $exists: true, $ne: null } });
      if (admins.length > 0) {
        const tokens = admins.map(a => a.fcmToken);
        await admin.messaging().sendEachForMulticast({
          tokens: tokens,
          notification: {
            title: "New Job Application 📋",
            body: `${fullName} applied for ${job.jobTitle}.`
          }
        });
      }
    } catch (err) {
      console.error("Admin Push Notification Error:", err);
    }

    res.status(201).json({
      success: true,
      message: "Application submitted successfully.",
      data: newApplication
    });

  } catch (error) {
    console.error("Apply Job Error:", error);
    if (error.name === "ValidationError" || error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: error.message,
        error: error.message,
      });
    }
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

/* ================= GET MY APPLICATIONS (USER) ================= */
export const getMyApplications = async (req, res) => {
  try {
    const applications = await JobApplication.find({ userId: req.user._id })
      .populate(
        "jobId",
        "jobTitle companyName location salaryPackage jobCategory workType requiredExperience priceType bannerImage"
      )
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      data: applications
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

/* ================= WITHDRAW APPLICATION (USER) ================= */
export const withdrawApplication = async (req, res) => {
  try {
    const { id } = req.params;
    const application = await JobApplication.findOne({ _id: id, userId: req.user._id });
    
    if (!application) {
      return res.status(404).json({ success: false, message: "Application not found" });
    }

    if (application.status !== "Applied") {
      return res.status(400).json({ success: false, message: "You can only withdraw applications that are still in the 'Applied' state." });
    }

    await JobApplication.findByIdAndDelete(id);

    res.status(200).json({ success: true, message: "Application withdrawn successfully." });
  } catch (error) {
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

/* ================= GET ALL APPLICATIONS (ADMIN) ================= */
export const getAllApplications = async (req, res) => {
  try {
    const { page = 1, limit = 10, search = "", status } = req.query;
    
    let query = {};

    if (status && status !== "All") {
      query.status = status;
    }

    if (search) {
      query.$or = [
        { fullName: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
        { applicationId: { $regex: search, $options: "i" } }
      ];
    }

    const total = await JobApplication.countDocuments(query);
    const applications = await JobApplication.find(query)
      .populate("jobId", "jobTitle companyName")
      .populate("userId", "name email")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));

    res.status(200).json({
      success: true,
      data: applications,
      total,
      page: parseInt(page),
      pages: Math.ceil(total / limit)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

/* ================= GET SINGLE APPLICATION (ADMIN) ================= */
export const getApplicationDetails = async (req, res) => {
  try {
    const { id } = req.params;
    const application = await JobApplication.findById(id)
      .populate("jobId")
      .populate("userId", "name email mobile");

    if (!application) {
      return res.status(404).json({ success: false, message: "Application not found" });
    }

    res.status(200).json({
      success: true,
      data: application
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

/* ================= UPDATE APPLICATION STATUS (ADMIN) ================= */
export const updateApplicationStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, hrNotes, message, interviewDate, interviewTime, interviewMode } = req.body;

    const application = await JobApplication.findById(id).populate("jobId", "jobTitle companyName");
    if (!application) {
      return res.status(404).json({ success: false, message: "Application not found" });
    }

    if (status) application.status = status;
    if (hrNotes !== undefined) application.hrNotes = hrNotes;
    
    if (interviewDate) application.interviewDate = new Date(interviewDate);
    if (interviewTime) application.interviewTime = interviewTime;
    if (interviewMode) application.interviewMode = interviewMode;

    if (status && status !== application.statusTimeline[application.statusTimeline.length - 1].status) {
      application.statusTimeline.push({
        status,
        updatedBy: req.admin._id,
        message: message || `Status updated to ${status}`
      });
      
      // Notify User
      const user = await User.findById(application.userId);
      if (user && user.fcmToken) {
        try {
           await admin.messaging().send({
            token: user.fcmToken,
            notification: {
              title: "Application Status Updated 🔔",
              body: `Your application for ${application.jobId.jobTitle} is now: ${status}.`
            }
          });
        } catch (err) {
           console.error("User Push Notification Error:", err);
        }
      }
    }

    await application.save();

    res.status(200).json({
      success: true,
      message: "Application updated successfully.",
      data: application
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

/* ================= GET DASHBOARD STATS (ADMIN) ================= */
export const getDashboardStats = async (req, res) => {
  try {
    const totalApplications = await JobApplication.countDocuments();
    
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todaysApplications = await JobApplication.countDocuments({ createdAt: { $gte: today } });
    
    const shortlisted = await JobApplication.countDocuments({ status: "Shortlisted" });
    const selected = await JobApplication.countDocuments({ status: "Selected" });
    const rejected = await JobApplication.countDocuments({ status: "Rejected" });

    res.status(200).json({
      success: true,
      data: {
        totalApplications,
        todaysApplications,
        shortlisted,
        selected,
        rejected
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};
