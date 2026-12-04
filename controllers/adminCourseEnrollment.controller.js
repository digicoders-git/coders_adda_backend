import mongoose from "mongoose";
import User from "../models/user.model.js";
import Course from "../models/course.model.js";
import UserProgress from "../models/UserProgress.js";
import Payment from "../models/payment.model.js";
import Certificate from "../models/certificate.model.js";
import Lecture from "../models/lecture.model.js";
import { calculateCourseVideoProgress } from "../utils/courseProgress.js";

// ✅ SECTION 1: Get Global Stats for Course Enrollments
export const getCourseEnrollmentStats = async (req, res) => {
  try {
    // 1. Total Enrolled Students (Unique users who purchased at least one course)
    const totalEnrolledStudents = await User.countDocuments({
      purchaseCourses: { $exists: true, $not: { $size: 0 } }
    });

    // Get all enrollments by unwinding purchaseCourses
    const enrollments = await User.aggregate([
      { $unwind: "$purchaseCourses" },
      { $project: { user: "$_id", course: "$purchaseCourses" } }
    ]);

    // 2. Total Courses Enrolled/Sold (including free ones)
    const totalCoursesSold = enrollments.length;

    // 3. Most Popular Course (Aggregated from User enrollments)
    const courseAggregation = await User.aggregate([
      { $unwind: "$purchaseCourses" },
      { $group: { _id: "$purchaseCourses", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 1 }
    ]);

    let mostPopularCourse = "N/A";
    if (courseAggregation.length > 0) {
      const popular = await Course.findById(courseAggregation[0]._id);
      mostPopularCourse = popular ? popular.title : "N/A";
    }

    // 4. Proper Avg Completion Rate Calculation (Uploaded Video Lectures Only)

    let totalCompletion = 0;
    if (enrollments.length > 0) {
      const videoLectures = await Lecture.find({ isActive: true, contentType: "video" })
        .select("_id course duration")
        .lean();

      const lecturesByCourse = {};
      const videoLectureIds = [];
      for (const l of videoLectures) {
        const cid = l.course.toString();
        if (!lecturesByCourse[cid]) lecturesByCourse[cid] = [];
        lecturesByCourse[cid].push(l);
        videoLectureIds.push(l._id);
      }

      const allProgressDocs = videoLectureIds.length > 0
        ? await UserProgress.find({ lecture: { $in: videoLectureIds } })
            .select("user course lecture watchedSeconds durationSeconds isCompleted")
            .lean()
        : [];

      const progressMap = {};
      for (const doc of allProgressDocs) {
        const key = `${doc.user.toString()}_${doc.course.toString()}`;
        if (!progressMap[key]) progressMap[key] = [];
        progressMap[key].push(doc);
      }

      let sumPercents = 0;
      enrollments.forEach((en) => {
        const cid = en.course.toString();
        const docs = progressMap[`${en.user.toString()}_${cid}`] || [];
        sumPercents += calculateCourseVideoProgress(lecturesByCourse[cid] || [], docs).progress;
      });
      totalCompletion = Math.round(sumPercents / enrollments.length);
    }

    res.status(200).json({
      success: true,
      data: {
        totalEnrolledStudents,
        totalCoursesSold,
        mostPopularCourse,
        avgCompletion: `${totalCompletion}%`
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ✅ SECTION 2: Get All Courses with Enrollment Info (Server-side Filtering)
export const getAllCoursesEnrollments = async (req, res) => {
  try {
    const { search, categoryId, priceType } = req.query;

    let query = {};
    if (search) query.title = { $regex: search, $options: "i" };
    if (categoryId && categoryId !== "all") query.category = categoryId;
    if (priceType && priceType !== "all") query.priceType = priceType;

    const courses = await Course.find(query).populate("category", "name").lean();

    const courseEnrollmentDetails = await Promise.all(
      courses.map(async (course) => {
        const enrolledCount = await User.countDocuments({ purchaseCourses: course._id });

        const revenueData = await Payment.aggregate([
          { $match: { itemId: course._id, itemType: "course", status: "success" } },
          { $group: { _id: null, total: { $sum: "$amount" } } }
        ]);
        const revenue = revenueData.length > 0 ? revenueData[0].total : 0;

        // Calculate Average Completion (Uploaded Video Lectures Only)
        const videoLectures = await Lecture.find({
          course: course._id,
          isActive: true,
          contentType: "video"
        })
          .select("_id duration")
          .lean();

        const courseEnrolledUsers = await User.find({ purchaseCourses: course._id }).select("_id").lean();
        const userIds = courseEnrolledUsers.map(u => u._id);

        let avgCompletion = 0;
        if (userIds.length > 0 && videoLectures.length > 0) {
          const videoIds = videoLectures.map(l => l._id);
          const progressDocs = await UserProgress.find({
            course: course._id,
            user: { $in: userIds },
            lecture: { $in: videoIds }
          })
            .select("user lecture watchedSeconds durationSeconds isCompleted")
            .lean();

          const docsByUser = {};
          for (const doc of progressDocs) {
            const uid = doc.user.toString();
            if (!docsByUser[uid]) docsByUser[uid] = [];
            docsByUser[uid].push(doc);
          }

          const totalPercents = userIds.reduce((acc, uid) => {
            const docs = docsByUser[uid.toString()] || [];
            return acc + calculateCourseVideoProgress(videoLectures, docs).progress;
          }, 0);

          avgCompletion = Math.round(totalPercents / userIds.length);
        }

        return {
          ...course,
          enrolledStudents: enrolledCount,
          revenue,
          avgCompletion: `${avgCompletion}%`
        };
      })
    );

    res.status(200).json({ success: true, data: courseEnrollmentDetails });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ✅ SECTION 3: Get Students for a Specific Course (Sidebar)
export const getCourseStudents = async (req, res) => {
  try {
    const { courseId } = req.params;
    const cid = new mongoose.Types.ObjectId(courseId);

    // Find users who purchased this course
    const students = await User.find({ purchaseCourses: cid })
      .select("name email mobile profilePicture isActive purchaseCourses")
      .lean();

    if (!students.length) return res.status(200).json({ success: true, data: [] });

    const videoLectures = await Lecture.find({
      course: cid,
      isActive: true,
      contentType: "video"
    })
      .select("_id duration")
      .lean();
    const videoIds = videoLectures.map(l => l._id);

    const studentIds = students.map(s => s._id);

    const progressDocs = videoIds.length > 0
      ? await UserProgress.find({
          course: cid,
          user: { $in: studentIds },
          lecture: { $in: videoIds }
        })
          .select("user lecture watchedSeconds durationSeconds isCompleted")
          .lean()
      : [];

    // Fetch issued certificates
    const issuedCertificates = await Certificate.find({
      course: cid,
      user: { $in: studentIds }
    }).lean();

    const progressMap = progressDocs.reduce((acc, curr) => {
      const uid = curr.user.toString();
      if (!acc[uid]) acc[uid] = [];
      acc[uid].push(curr);
      return acc;
    }, {});

    const certMap = issuedCertificates.reduce((acc, curr) => {
      acc[curr.user.toString()] = curr;
      return acc;
    }, {});

    const result = students.map(s => {
      const userDocs = progressMap[s._id.toString()] || [];
      const stats = calculateCourseVideoProgress(videoLectures, userDocs);
      const cert = certMap[s._id.toString()];
      return {
        ...s,
        progress: stats.progress,
        isCertificateIssued: !!cert,
        certificateUrl: cert ? cert.certificateUrl : null,
        certificateId: cert ? cert.certificateId : null,
        isCourseBlocked: false // Placeholder
      };
    });

    res.status(200).json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ✅ SECTION 4: Toggle Course Access (Block/Unblock)
export const toggleCourseAccess = async (req, res) => {
  try {
    const { userId, courseId } = req.body;
    
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ message: "User not found" });

    const courseIndex = user.purchaseCourses.findIndex(id => id.toString() === courseId.toString());
    let isBlocked = false;

    if (courseIndex > -1) {
      // Block access: Remove from purchaseCourses
      user.purchaseCourses.splice(courseIndex, 1);
      isBlocked = true;

      const course = await mongoose.model("Course").findById(courseId);
      
      const { Notification } = await import("../models/notification.model.js");
      const { processNotification } = await import("../controllers/notification.controller.js");
      const { sendCustomSms } = await import("../utils/sendSms.js");

      const notification = new Notification({
        title: "Course Access Blocked 🚫",
        body: `Hi ${user.name}, your access to the course "${course?.title || 'Unknown'}" has been blocked by the admin. Contact support for details.`,
        priority: "High",
        targetGroup: "Specific",
        targetUsers: [user._id.toString()],
        status: "Pending"
      });
      await notification.save();
      processNotification(notification).catch(err => console.error("Block Course Push error:", err));

      if (user.mobile) {
        sendCustomSms(user.mobile, `Hi ${user.name}, your access to a CodersAdda course has been blocked by the admin. Please contact support.`)
          .catch(err => console.error("Block Course SMS error:", err));
      }
    } else {
      // Unblock access: Add to purchaseCourses
      user.purchaseCourses.push(courseId);
    }

    await user.save();

    res.status(200).json({ success: true, message: `Course access ${isBlocked ? 'blocked' : 'restored'} successfully` });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ✅ SECTION 5: Reset Progress
export const resetCourseProgress = async (req, res) => {
  try {
    const { userId, courseId } = req.body;
    await UserProgress.deleteMany({ user: userId, course: courseId });
    res.status(200).json({ success: true, message: "Course progress reset successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ✅ SECTION 6: Get Detailed Course Analytics
export const getCourseAnalytics = async (req, res) => {
  try {
    const { courseId } = req.params;
    const cid = new mongoose.Types.ObjectId(courseId);

    const enrolledUsers = await User.find({ purchaseCourses: cid }).select("_id").lean();
    const totalEnrolled = enrolledUsers.length;
    const videoLectures = await Lecture.find({
      course: cid,
      isActive: true,
      contentType: "video"
    })
      .select("_id duration")
      .lean();
    const videoIds = videoLectures.map(l => l._id);

    // 1. Revenue
    const revenueData = await Payment.aggregate([
      { $match: { itemId: cid, itemType: "course", status: "success" } },
      { $group: { _id: null, total: { $sum: "$amount" } } }
    ]);
    const totalRevenue = revenueData.length > 0 ? revenueData[0].total : 0;

    // 2. Progress & Watch Time Aggregation (Uploaded Video Lectures Only)
    const progressDocs = videoIds.length > 0
      ? await UserProgress.find({
          course: cid,
          lecture: { $in: videoIds }
        })
          .select("user lecture watchedSeconds durationSeconds isCompleted")
          .lean()
      : [];

    const docsByUser = {};
    for (const doc of progressDocs) {
      const uid = doc.user.toString();
      if (!docsByUser[uid]) docsByUser[uid] = [];
      docsByUser[uid].push(doc);
    }

    let totalCompletionSum = 0;
    let totalWatchTimeSeconds = 0;
    let distribution = { "0-25%": 0, "25-50%": 0, "50-75%": 0, "75-100%": 0 };

    const studentStats = enrolledUsers.map((eu) => {
      const uid = eu._id.toString();
      const s = calculateCourseVideoProgress(videoLectures, docsByUser[uid] || []);
      totalCompletionSum += s.progress;
      totalWatchTimeSeconds += s.watchedSeconds;

      if (s.progress <= 25) distribution["0-25%"]++;
      else if (s.progress <= 50) distribution["25-50%"]++;
      else if (s.progress <= 75) distribution["50-75%"]++;
      else distribution["75-100%"]++;

      return { userId: eu._id, ...s };
    });

    const avgCompletion = totalEnrolled > 0 ? Math.round(totalCompletionSum / totalEnrolled) : 0;
    const avgWatchTime = totalEnrolled > 0 ? Math.round((totalWatchTimeSeconds / totalEnrolled) / 60) : 0;

    // 3. Trend (Monthly)
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    const enrollmentTrend = await Payment.aggregate([
      { $match: { itemId: cid, itemType: "course", status: "success", createdAt: { $gte: sixMonthsAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
          count: { $sum: 1 }
        }
      },
      { $sort: { "_id": 1 } }
    ]);

    // 4. Top Students
    const topPerforming = studentStats
      .filter((st) => st.progress > 0 || st.watchedSeconds > 0)
      .sort((a, b) => b.progress - a.progress || b.watchedSeconds - a.watchedSeconds)
      .slice(0, 5);
    const topStudents = await Promise.all(topPerforming.map(async (st) => {
      const u = await User.findById(st.userId).select("name email profilePicture").lean();
      return { ...u, progress: st.progress };
    }));

    res.status(200).json({
      success: true,
      data: {
        summary: {
          totalEnrolled,
          totalRevenue,
          avgCompletion: `${avgCompletion}%`,
          avgWatchTime: `${avgWatchTime} min`
        },
        enrollmentTrend,
        distribution,
        topStudents
      }
    });

  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
