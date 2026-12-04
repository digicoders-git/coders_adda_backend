import jwt from "jsonwebtoken";
import UserProgress from "../models/UserProgress.js";
import Course from "../models/course.model.js";
import Certificate from "../models/certificate.model.js";
import CertificateTemplate from "../models/certificateTemplate.model.js";
import { generateCertificate } from "../utils/certificateGenerator.js";
import { sendCertificateNotification } from "./notification.controller.js";
import { getUserCourseVideoProgress } from "../utils/courseProgress.js";

const registerProgressSocket = (socket, io) => {
  let userId = null;

  // 1️⃣ App will authenticate socket using JWT
  // socket.on("auth", (token) => {
  //   try {
  //     const decoded = jwt.verify(token, process.env.JWT_SECRET);

  //     // Tumhare token me: decoded.userId hota hai
  //     userId = decoded.userId;

  //     socket.join(`user:${userId}`);
  //     console.log("✅ Socket authenticated for user:", userId);
  //   } catch (err) {
  //     console.log("❌ Invalid socket token");
  //     socket.disconnect();
  //   }
  // });
  socket.on("auth", (token) => {
    try {
      console.log("🔑 Token received:", token.slice(0, 30));
      console.log("🧪 JWT_SECRET from env:", process.env.JWT_SECRET);

      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      console.log("🧾 Decoded token:", decoded);

      userId = decoded.userId;

      socket.join(`user:${userId}`);
      console.log("✅ Socket authenticated for user:", userId);

    } catch (err) {
      console.log("❌ Socket auth error:", err.message);
      socket.disconnect();
    }
  });


  // 2️⃣ App will send progress updates
  socket.on("progress:update", async (data) => {
    try {
      if (!userId) {
        return socket.emit("progress:error", { message: "Not authenticated" });
      }

      const {
        courseId,
        topicId,
        lectureId,
        watchedSeconds,
        durationSeconds
      } = data;

      // Basic validation
      if (!courseId || !topicId || !lectureId || !durationSeconds) {
        return socket.emit("progress:error", { message: "Missing fields" });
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

      if (courseProgress.isCourseCompleted) {
        // Check if course has a template
        const courseData = await Course.findById(courseId).select("certificateTemplate");
        if (courseData?.certificateTemplate) {
          const template = await CertificateTemplate.findById(courseData.certificateTemplate);
          if (template) {
            const existingCert = await Certificate.findOne({ user: userId, course: courseId });
            if (existingCert) {
              socket.emit("certificate:issued", {
                certificateUrl: existingCert.certificateUrl,
                message: "Congratulations! You've earned a certificate."
              });
            } else {
              const certificate = await generateCertificate(userId, courseId, template);
              if (certificate) {
                socket.emit("certificate:issued", {
                  certificateUrl: certificate.certificateUrl,
                  message: "Congratulations! You've earned a certificate."
                });

              // Trigger App & Email Notification
              sendCertificateNotification(userId, courseId, certificate.certificateUrl).catch(err => {
                 console.error("[SOCKET] Failed to send certificate notification:", err);
              });
            }
            } // Close the else block
          }
        }
      }

      // Acknowledge to app
      socket.emit("progress:saved", {
        lectureId,
        success: true,
        isCompleted: completed
      });
    } catch (err) {
      console.error("❌ Socket progress error:", err);
      socket.emit("progress:error", { message: "Server error" });
    }
  });
};

export default registerProgressSocket;
