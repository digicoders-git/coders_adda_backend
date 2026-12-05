import Payment from "../models/payment.model.js";
import Course from "../models/course.model.js";
import Ebook from "../models/ebook.model.js";
import Job from "../models/job.model.js";
import Subscription from "../models/subscription.model.js";
import User from "../models/user.model.js";
import CourseCategory from "../models/courseCategory.model.js";
import EbooksCategory from "../models/ebooksCategory.model.js";
import mongoose from "mongoose";

const SALES_ITEM_TYPES = ["course", "ebook", "job", "subscription", "lecture"];

/* ================= SECTION 1: Get Global Sales Stats ================= */
export const getSalesDashboardData = async (req, res) => {
  try {
    const { chartFilter = "monthly" } = req.query;

    // 1. Lifetime Stats (only actual product/subscription sales, excluding wallet topups/withdrawals/referrals)
    const lifetimeStats = await Payment.aggregate([
      { $match: { status: "success", itemType: { $in: SALES_ITEM_TYPES } } },
      {
        $group: {
          _id: "$itemType",
          totalRevenue: { $sum: "$amount" },
          totalSales: { $sum: 1 }
        }
      }
    ]);

    const statsMap = {
      totalRevenue: 0,
      totalSalesCount: 0,
      course: 0,
      ebook: 0,
      job: 0,
      subscription: 0,
      lecture: 0
    };

    lifetimeStats.forEach(stat => {
      statsMap[stat._id] = stat.totalRevenue;
      statsMap.totalRevenue += stat.totalRevenue;
      statsMap.totalSalesCount += stat.totalSales;
    });

    // 2. Chart Data (Trends)
    let daysBack = 30;
    if (chartFilter === "weekly") daysBack = 90;
    if (chartFilter === "monthly") daysBack = 365;
    if (chartFilter === "yearly") daysBack = 3650;

    const matchStage = { status: "success", itemType: { $in: SALES_ITEM_TYPES } };
    if (chartFilter !== "allTime") {
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - daysBack);
      startDate.setHours(0, 0, 0, 0);
      matchStage.createdAt = { $gte: startDate };
    }

    const formatMap = {
      daily: "%Y-%m-%d",
      weekly: "%Y-%U",
      monthly: "%Y-%m",
      yearly: "%Y",
      allTime: "%Y-%m"
    };
    const format = formatMap[chartFilter] || "%Y-%m-%d";

    const trends = await Payment.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: {
            date: { $dateToString: { format: format, date: "$createdAt" } },
            type: "$itemType"
          },
          amount: { $sum: "$amount" }
        }
      },
      { $sort: { "_id.date": 1 } }
    ]);

    res.status(200).json({
      success: true,
      data: {
        lifetime: statsMap,
        trends: trends
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/* ================= SECTION 2: Get Item Specific Detailed Sales ================= */
export const getItemSalesData = async (req, res) => {
  try {
    const { itemType, chartFilter = "daily" } = req.query;

    if (!itemType) {
      return res.status(400).json({ success: false, message: "itemType is required" });
    }

    // 1. Total Items Count
    let totalItems = 0;
    if (itemType === "course") totalItems = await Course.countDocuments();
    else if (itemType === "ebook") totalItems = await Ebook.countDocuments();
    else if (itemType === "job") totalItems = await Job.countDocuments();
    else if (itemType === "subscription") totalItems = await Subscription.countDocuments();
    else if (itemType === "lecture") totalItems = await mongoose.model("Lecture").countDocuments({ privacy: "locked", price: { $gt: 0 } });

    // 2. Period Revenue & Students
    let daysBack = 1; // Default for daily
    if (chartFilter === "weekly") daysBack = 7;
    if (chartFilter === "monthly") daysBack = 30;
    if (chartFilter === "yearly") daysBack = 365;

    const periodMatchStage = { itemType, status: "success" };
    if (chartFilter !== "allTime") {
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - daysBack);
      startDate.setHours(0, 0, 0, 0);
      periodMatchStage.createdAt = { $gte: startDate };
    }

    const periodStats = await Payment.aggregate([
      { $match: periodMatchStage },
      {
        $group: {
          _id: null,
          revenue: { $sum: "$amount" },
          students: { $addToSet: "$user" }
        }
      }
    ]);

    const stats = {
      totalItems,
      periodRevenue: periodStats[0]?.revenue || 0,
      periodStudents: periodStats[0]?.students?.length || 0
    };

    // 3. Trends
    let chartDaysBack = 30;
    if (chartFilter === "weekly") chartDaysBack = 90;
    if (chartFilter === "monthly") chartDaysBack = 365;
    if (chartFilter === "yearly") chartDaysBack = 3650;

    const chartMatchStage = { itemType, status: "success" };
    if (chartFilter !== "allTime") {
      const chartStartDate = new Date();
      chartStartDate.setDate(chartStartDate.getDate() - chartDaysBack);
      chartMatchStage.createdAt = { $gte: chartStartDate };
    }

    const formatMap = {
      daily: "%Y-%m-%d",
      weekly: "%Y-%U",
      monthly: "%Y-%m",
      yearly: "%Y",
      allTime: "%Y-%m"
    };
    const format = formatMap[chartFilter] || "%Y-%m-%d";

    const trends = await Payment.aggregate([
      { $match: chartMatchStage },
      {
        $group: {
          _id: { $dateToString: { format: format, date: "$createdAt" } },
          amount: { $sum: "$amount" }
        }
      },
      { $sort: { "_id": 1 } }
    ]);

    // 4. Distribution logic
    let distribution = [];
    if (itemType === "course" || itemType === "ebook") {
      const model = itemType === "course" ? Course : Ebook;
      const categoryModel = itemType === "course" ? CourseCategory : EbooksCategory;

      distribution = await Payment.aggregate([
        { $match: periodMatchStage },
        {
          $lookup: {
            from: model.collection.name,
            localField: "itemId",
            foreignField: "_id",
            as: "itemDetails"
          }
        },
        { $unwind: "$itemDetails" },
        {
          $lookup: {
            from: categoryModel.collection.name,
            localField: "itemDetails.category",
            foreignField: "_id",
            as: "categoryDetails"
          }
        },
        { $unwind: "$categoryDetails" },
        {
          $group: {
            _id: "$categoryDetails.name",
            value: { $sum: "$amount" }
          }
        }
      ]);
    } else if (itemType === "job") {
      distribution = await Payment.aggregate([
        { $match: periodMatchStage },
        {
          $lookup: {
            from: Job.collection.name,
            localField: "itemId",
            foreignField: "_id",
            as: "itemDetails"
          }
        },
        { $unwind: "$itemDetails" },
        {
          $group: {
            _id: "$itemDetails.jobCategory",
            value: { $sum: "$amount" }
          }
        }
      ]);
    } else if (itemType === "subscription") {
      distribution = await Payment.aggregate([
        { $match: periodMatchStage },
        {
          $lookup: {
            from: Subscription.collection.name,
            localField: "itemId",
            foreignField: "_id",
            as: "itemDetails"
          }
        },
        { $unwind: "$itemDetails" },
        {
          $group: {
            _id: "$itemDetails.planType",
            value: { $sum: "$amount" }
          }
        }
      ]);
    } else if (itemType === "lecture") {
      distribution = await Payment.aggregate([
        { $match: periodMatchStage },
        {
          $lookup: {
            from: "lectures",
            localField: "itemId",
            foreignField: "_id",
            as: "itemDetails"
          }
        },
        { $unwind: "$itemDetails" },
        {
          $lookup: {
            from: Course.collection.name,
            localField: "itemDetails.course",
            foreignField: "_id",
            as: "courseDetails"
          }
        },
        { $unwind: "$courseDetails" },
        {
          $group: {
            _id: "$courseDetails.title",
            value: { $sum: "$amount" }
          }
        }
      ]);
    }

    // 5. Success Transactions (limit 50)
    const successTransactions = await Payment.find(periodMatchStage)
      .sort({ createdAt: -1 })
      .limit(50)
      .populate("user", "name mobile profilePicture")
      .lean();

    for (let txn of successTransactions) {
      if (itemType === "course") {
        const c = await Course.findById(txn.itemId).select("title badge");
        txn.itemDetails = c;
      } else if (itemType === "ebook") {
        const e = await Ebook.findById(txn.itemId).select("title authorName");
        txn.itemDetails = e;
      } else if (itemType === "job") {
        const j = await Job.findById(txn.itemId).select("jobTitle companyName");
        txn.itemDetails = { title: j?.jobTitle, companyName: j?.companyName };
      } else if (itemType === "subscription") {
        const s = await Subscription.findById(txn.itemId).select("planType duration");
        txn.itemDetails = { title: s?.planType, duration: s?.duration };
      } else if (itemType === "lecture") {
        const l = await mongoose.model("Lecture").findById(txn.itemId).select("title course");
        let courseTitle = "";
        if (l && l.course) {
          const c = await Course.findById(l.course).select("title");
          if (c) courseTitle = c.title;
        }
        txn.itemDetails = { title: l?.title, courseTitle: courseTitle };
      }
    }

    // 6. Failed Transactions (limit 50)
    const failedMatchStage = { ...periodMatchStage, status: "failed" };
    const failedTransactions = await Payment.find(failedMatchStage)
      .sort({ createdAt: -1 })
      .limit(50)
      .populate("user", "name mobile")
      .lean();

    for (let txn of failedTransactions) {
      if (itemType === "course") {
        const c = await Course.findById(txn.itemId).select("title");
        txn.itemDetails = c;
      } else if (itemType === "ebook") {
        const e = await Ebook.findById(txn.itemId).select("title");
        txn.itemDetails = e;
      } else if (itemType === "job") {
        const j = await Job.findById(txn.itemId).select("jobTitle");
        txn.itemDetails = { title: j?.jobTitle };
      } else if (itemType === "subscription") {
        const s = await Subscription.findById(txn.itemId).select("planType");
        txn.itemDetails = { title: s?.planType };
      } else if (itemType === "lecture") {
        const l = await mongoose.model("Lecture").findById(txn.itemId).select("title");
        txn.itemDetails = { title: l?.title };
      }
    }

    res.status(200).json({
      success: true,
      data: {
        stats,
        trends,
        distribution,
        successTransactions,
        failedTransactions
      }
    });

  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
