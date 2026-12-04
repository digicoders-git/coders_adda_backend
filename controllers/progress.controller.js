import UserProgress from "../models/UserProgress.js";
import Lecture from "../models/lecture.model.js";
import Course from "../models/course.model.js";
import Certificate from "../models/certificate.model.js";
import CertificateTemplate from "../models/certificateTemplate.model.js";
import { generateCertificate } from "../utils/certificateGenerator.js";
import { sendCertificateNotification } from "./notification.controller.js";
import { getUserCourseVideoProgress } from "../utils/courseProgress.js";

export const updateProgressREST = async (req, res) => {
  try {
    const userId = req.user.id;

    const {
      courseId,
      topicId,
      lectureId,
      watchedSeconds,
      durationSeconds
    } = req.body;

    // Basic validation
    if (!courseId || !topicId || !lectureId || !durationSeconds) {
      return res.status(400).json({ success: false, message: "Missing required fields" });
    }

    // (A) Limit watchedSeconds so it doesn't exceed duration
    const safeWatchedSeconds = Math.min(watchedSeconds, durationSeconds);

    // (B) Preserve prior completion and normalize completed videos to full duration
    const existingProgress = await UserProgress.findOne({
      user: userId,
      lecture: lectureId
    })
      .select("isCompleted watchedSeconds")
      .lean();

    const progressPercent = (safeWatchedSeconds / durationSeconds) * 100;
    const completed = Boolean(existingProgress?.isCompleted) || progressPercent >= 90;
    const storedWatchedSeconds = completed
      ? Math.max(safeWatchedSeconds, existingProgress?.watchedSeconds || 0, durationSeconds)
      : Math.max(safeWatchedSeconds, existingProgress?.watchedSeconds || 0);

    // Upsert = insert or update
    await UserProgress.findOneAndUpdate(
      {
        user: userId,
        lecture: lectureId
      },
      {
        user: userId,
        course: courseId,
        topic: topicId,
        lecture: lectureId,
        watchedSeconds: storedWatchedSeconds,
        durationSeconds,
        isCompleted: completed
      },
      {
        upsert: true,
        new: true
      }
    );

    // 📜 CERTIFICATE LOGIC: Check course completion (ALL UPLOADED VIDEO LECTURES COMPLETED)
    const courseProgress = await getUserCourseVideoProgress(userId, courseId);
    const activeVideosCount = courseProgress.totalVideos;
    const completedVideosCount = courseProgress.completedVideos;

    console.log(`[REST] Progress: User ${userId} completed ${completedVideosCount}/${activeVideosCount} video lectures`);

    let certificateIssued = false;
    let certificateUrl = null;
    let debugReason = "";

    if (courseProgress.isCourseCompleted) {
      console.log(`[REST] All video lectures completed. Checking certificate template...`);
      // Check if course has a template
      const courseData = await Course.findById(courseId).select("certificateTemplate");
      if (courseData?.certificateTemplate) {
        const template = await CertificateTemplate.findById(courseData.certificateTemplate);
        if (template) {
          console.log(`[REST] Generating certificate...`);
          try {
            const existingCert = await Certificate.findOne({ user: userId, course: courseId });
            if (existingCert) {
              console.log(`[REST] Certificate already exists for this user and course.`);
              certificateIssued = true;
              certificateUrl = existingCert.certificateUrl;
              debugReason = "Already existed";
            } else {
              const certificate = await generateCertificate(userId, courseId, template);
            if (certificate) {
              certificateIssued = true;
              certificateUrl = certificate.certificateUrl;
              debugReason = "Success";
              console.log(`[REST] Certificate generated successfully!`);
              
              // Trigger App & Email Notification
              sendCertificateNotification(userId, courseId, certificateUrl).catch(err => {
                 console.error("[REST] Failed to send certificate notification:", err);
              });
            } else {
              debugReason = "generateCertificate returned null";
            }
            } // Close the else block
          } catch(certError) {
             debugReason = "Puppeteer Error: " + certError.message;
             console.error(`[REST] Certificate Generation Failed:`, certError);
          }
        } else {
          debugReason = "Template ID not found in DB";
          console.log(`[REST] Template not found in DB`);
        }
      } else {
        debugReason = "Course has no certificateTemplate attached";
        console.log(`[REST] Course has no template attached`);
      }
    } else {
      debugReason = `Completed ${completedVideosCount} of ${activeVideosCount} video lectures`;
    }

    return res.status(200).json({
      success: true,
      message: "Progress updated successfully",
      certificateIssued,
      certificateUrl,
      debugReason
    });

  } catch (error) {
    console.error("❌ REST Progress update error:", error);
    return res.status(500).json({ success: false, message: "Internal server error" });
  }
};

export const getProgressByCourseREST = async (req, res) => {
  try {
    const userId = req.user.id;
    const { courseId } = req.params;

    if (!courseId) {
      return res.status(400).json({ success: false, message: "Course ID is required" });
    }

    const progressDocs = await UserProgress.find({ user: userId, course: courseId });
    return res.status(200).json({
      success: true,
      data: progressDocs
    });
  } catch (error) {
    console.error("[REST] Error fetching progress:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
};

export const getRecentProgress = async (req, res) => {
  try {
    const userId = req.user.id;
    
    // Find the most recently watched lecture that is NOT completed
    const recentProgress = await UserProgress.findOne({ 
      user: userId, 
      isCompleted: false 
    })
    .sort({ updatedAt: -1 })
    .populate('course', 'title thumbnail')
    .populate('lecture', 'title videoUrl duration');

    if (!recentProgress) {
      return res.status(200).json({ success: true, data: null });
    }

    return res.status(200).json({
      success: true,
      data: recentProgress
    });
  } catch (error) {
    console.error("[REST] Error fetching recent progress:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
};
