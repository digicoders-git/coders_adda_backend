import crypto from "crypto";
import mongoose from "mongoose";
import razorpay from "../config/razorpay.js";
import Payment from "../models/payment.model.js";
import User from "../models/user.model.js";
import Coupon from "../models/coupon.model.js";
import { purchasableItemsMap } from "../services/purchasableItemsMap.js";
import { generateSlipBuffer } from "../utils/generateSlip.js";
import { sendCustomSms } from "../utils/sendSms.js";
import { calculateInstructorEarning } from "../utils/earningHandler.js";

const sanitizeFailureReason = (raw, fallback = "Payment cancelled / failed") => {
  if (raw === undefined || raw === null) return fallback;
  const str = String(raw).trim();
  const lower = str.toLowerCase();
  if (!str || lower === "undefined" || lower === "null") {
    return fallback;
  }
  return str;
};

/* ===============================
   1️⃣ CREATE ORDER
================================ */
export const createOrder = async (req, res) => {
  try {
    const userId = req.user._id;
    const { itemType, itemId, couponCode } = req.body;

    const config = purchasableItemsMap[itemType];
    if (!config) return res.status(400).json({ message: "Invalid item type" });

    const item = await config.model.findById(itemId);
    if (!item) return res.status(404).json({ message: "Item not found" });

    // Lectures don't have a priceType — skip this check for them
    if (config.priceTypeField && item[config.priceTypeField] === "free") {
      return res.status(400).json({ message: "This item is free. Use free enroll API." });
    }

    const amount = item[config.priceField];

    // 🔥 Coupon Logic Injection
    let finalAmount = amount;
    let discountAmount = 0;
    let appliedCoupon = null;

    if (couponCode) {
      const coupon = await Coupon.findOne({ code: couponCode.toUpperCase(), isActive: true });

      if (!coupon) {
        return res.status(400).json({ message: "Invalid or inactive coupon" });
      }

      if (coupon.validTill && new Date(coupon.validTill) < new Date()) {
        return res.status(400).json({ message: "Coupon expired" });
      }

      if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
        return res.status(400).json({ message: "Coupon limit reached" });
      }

      if (coupon.usedBy && coupon.usedBy.includes(userId)) {
        return res.status(400).json({ message: "You have already used this coupon" });
      }

      if (amount < coupon.minPurchaseAmount) {
        return res.status(400).json({ message: `Minimum purchase of ₹${coupon.minPurchaseAmount} required for this coupon` });
      }

      discountAmount = (Number(amount) * Number(coupon.discountPercent)) / 100;

      if (coupon.maxDiscountAmount && Number(coupon.maxDiscountAmount) > 0) {
        discountAmount = Math.min(discountAmount, Number(coupon.maxDiscountAmount));
      }

      finalAmount = Math.max(0, amount - discountAmount);
      appliedCoupon = coupon;
    }

    const order = await razorpay.orders.create({
      amount: Math.round(finalAmount * 100), // Ensuring it's an integer
      currency: "INR",
      receipt: "rcpt_" + Date.now()
    });

    // 🔥 DB me create karo (full response save)
    const payment = await Payment.create({
      user: userId,
      itemType,
      itemId,
      amount: finalAmount, // Save actual amount user paid
      coupon: appliedCoupon ? {
        code: appliedCoupon.code,
        discountAmount: discountAmount
      } : undefined,
      razorpay: {
        order: order,
        status: "created"
      },
      status: "created"
    });

    return res.json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      key: process.env.RAZORPAY_KEY_ID
    });
  } catch (err) {
    console.error("Create order error:", err);
    const statusCode = err.statusCode || 500;
    const message = err.error?.description || err.message || "Order creation failed";
    return res.status(statusCode).json({ success: false, message });
  }
};

/* ===============================
   2️⃣ VERIFY PAYMENT
================================ */
export const verifyPayment = async (req, res) => {
  try {
    const userId = req.user._id;
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature
    } = req.body;

    const payment = await Payment.findOne({ "razorpay.order.id": razorpay_order_id });

    if (!payment) {
      return res.status(404).json({ message: "Payment record not found" });
    }

    // 🔐 Verify signature
    const body = razorpay_order_id + "|" + razorpay_payment_id;

    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(body)
      .digest("hex");

    if (expectedSignature !== razorpay_signature) {
      // ❌ FAILED PAYMENT
      payment.status = "failed";
      payment.razorpay.payment = req.body;
      payment.razorpay.status = "failed";
      payment.failureReason = "Signature mismatch";
      await payment.save();

      return res.status(400).json({ message: "Invalid payment signature" });
    }

    // ✅ SUCCESS PAYMENT
    payment.status = "success";
    payment.razorpay.payment = req.body;
    payment.razorpay.status = "captured";
    await payment.save();

    // ✅ ONLY COURSE CASE me user schema update hoga
    // if (payment.itemType === "course") {
    //   await User.findByIdAndUpdate(userId, {
    //     $addToSet: { purchaseCourses: payment.itemId }
    //   });
    // }

    // const user = await User.findById(userId);

    // const config = purchasableItemsMap[payment.itemType];
    // if (!config) throw new Error("Invalid item type");

    // await config.unlock(user, payment.itemId);
    // await user.save();

    const user = await User.findById(userId);

    const config = purchasableItemsMap[payment.itemType];
    if (!config) throw new Error("Invalid item type");

    // 🔥 Pass payment details so lecture unlock can store paymentId
    const paymentDetails = {
      paymentId: razorpay_payment_id,
      orderId: razorpay_order_id
    };
    await config.unlock(user, payment.itemId, paymentDetails);
    await user.save();

    payment.status = "success";
    payment.razorpay.payment = req.body;
    payment.razorpay.status = "captured";
    await payment.save();

    // 🔥 Calculate Instructor Earning
    if (payment.itemType === "course") {
      await calculateInstructorEarning(payment.itemId, payment.amount);
    }

    // 🔥 Increment Coupon Usage Count
    if (payment.coupon?.code) {
      await Coupon.findOneAndUpdate(
        { code: payment.coupon.code.toUpperCase() },
        { 
          $inc: { usedCount: 1 },
          $push: { usedBy: userId }
        }
      );
    }


    return res.json({
      success: true,
      message: "Payment successful & recorded"
    });
  } catch (err) {
    console.error("Verify payment error:", err);
    return res.status(500).json({ message: "Payment verification failed" });
  }
};

/* ===============================
   3️⃣ RECORD PAYMENT FAILURE
================================ */
export const recordPaymentFailure = async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, error_description, error_reason } = req.body;

    const payment = await Payment.findOne({ "razorpay.order.id": razorpay_order_id });

    if (!payment) {
      return res.status(404).json({ message: "Payment record not found" });
    }

    const cleanReason =
      sanitizeFailureReason(error_description, "") ||
      sanitizeFailureReason(error_reason, "Payment cancelled by user");

    payment.status = "failed";
    payment.razorpay.status = "failed";
    payment.razorpay.payment = { id: razorpay_payment_id, error: req.body };
    payment.failureReason = cleanReason;

    await payment.save();

    return res.json({ success: true, message: "Failure recorded" });
  } catch (err) {
    console.error("Record failure error:", err);
    return res.status(500).json({ message: "Failed to record payment failure" });
  }
};

/* ===============================
   4️⃣ WALLET PAYMENT
================================ */
export const payWithWallet = async (req, res) => {
  try {
    const userId = req.user._id;
    const { itemType, itemId, couponCode } = req.body;

    const config = purchasableItemsMap[itemType];
    if (!config) return res.status(400).json({ success: false, message: "Invalid item type" });

    const item = await config.model.findById(itemId);
    if (!item) return res.status(404).json({ success: false, message: "Item not found" });

    const amount = item[config.priceField];

    // 🔥 Coupon Logic
    let finalAmount = amount;
    let discountAmount = 0;
    let appliedCoupon = null;

    if (couponCode) {
      const coupon = await Coupon.findOne({ code: couponCode.toUpperCase(), isActive: true });

      if (!coupon) {
        return res.status(400).json({ success: false, message: "Invalid or inactive coupon" });
      }

      if (coupon.validTill && new Date(coupon.validTill) < new Date()) {
        return res.status(400).json({ success: false, message: "Coupon expired" });
      }

      if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
        return res.status(400).json({ success: false, message: "Coupon limit reached" });
      }

      if (coupon.usedBy && coupon.usedBy.includes(userId)) {
        return res.status(400).json({ success: false, message: "You have already used this coupon" });
      }

      if (amount < coupon.minPurchaseAmount) {
        return res.status(400).json({ success: false, message: `Minimum purchase of ₹${coupon.minPurchaseAmount} required` });
      }

      discountAmount = (amount * coupon.discountPercent) / 100;
      if (coupon.maxDiscountAmount) {
        discountAmount = Math.min(discountAmount, coupon.maxDiscountAmount);
      }

      finalAmount = Math.max(0, amount - discountAmount);
      appliedCoupon = coupon;
    }

    const user = await User.findById(userId);

    // Already purchased/unlocked check
    if (itemType === "course" && user.purchaseCourses.includes(itemId)) {
      return res.status(400).json({ success: false, message: "You are already enrolled in this course." });
    }
    if (itemType === "ebook" && user.purchaseEbooks.includes(itemId)) {
      return res.status(400).json({ success: false, message: "You already own this E-Book." });
    }
    if ((itemType === "job" || itemType === "jobV2" || itemType === "jobV3") && user.purchaseJobs.includes(itemId)) {
      return res.status(400).json({ success: false, message: "You have already unlocked this job." });
    }
    // Note: Subscription allows re-purchase/upgrade — handled in unlock logic

    // 🔥 Check Balance
    if (user.walletBalance < finalAmount) {
      return res.status(400).json({
        success: false,
        message: "Insufficient wallet balance."
      });
    }

    // 🔥 Deduct Balance
    user.walletBalance -= finalAmount;

    // 🔥 Unlock Item
    await config.unlock(user, itemId);
    await user.save();

    // 🔥 Create Payment Record
    await Payment.create({
      user: userId,
      itemType,
      itemId,
      amount: finalAmount,
      paymentMethod: "wallet",
      status: "success",
      coupon: appliedCoupon ? {
        code: appliedCoupon.code,
        discountAmount: discountAmount
      } : undefined
    });

    // 💳 Increment Coupon Count and add user
    if (appliedCoupon) {
      appliedCoupon.usedCount += 1;
      appliedCoupon.usedBy.push(userId);
      await appliedCoupon.save();
    }

    // 🔥 Calculate Instructor Earning
    if (itemType === "course") {
      await calculateInstructorEarning(itemId, amount);
    }

    return res.json({
      success: true,
      message: `${itemType.charAt(0).toUpperCase() + itemType.slice(1)} purchased successfully using wallet balance.`,
      newBalance: user.walletBalance
    });

  } catch (error) {
    console.error("Wallet payment error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/* ===============================
   5️⃣ WALLET TOP-UP (RAZORPAY ORDER + VERIFY)
================================ */
export const createTopupOrder = async (req, res) => {
  try {
    const userId = req.user._id;
    const numericAmount = Number(req.body.amount);

    if (!Number.isFinite(numericAmount) || numericAmount < 1) {
      return res.status(400).json({
        success: false,
        message: "Minimum top-up amount is ₹1",
      });
    }
    if (numericAmount > 2000) {
      return res.status(400).json({
        success: false,
        message: "Maximum top-up limit is ₹2,000 per transaction",
      });
    }

    const order = await razorpay.orders.create({
      amount: Math.round(numericAmount * 100),
      currency: "INR",
      receipt: `topup_${Date.now()}`,
      notes: {
        userId: userId.toString(),
        itemType: "wallet_deposit",
      },
    });

    await Payment.create({
      user: userId,
      itemType: "wallet_deposit",
      itemId: userId,
      paymentMethod: "razorpay",
      amount: numericAmount,
      razorpay: {
        order,
        status: "created",
      },
      status: "created",
    });

    return res.json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      key: process.env.RAZORPAY_KEY_ID,
    });
  } catch (err) {
    console.error("Create top-up order error:", err);
    const statusCode = err.statusCode || 500;
    const message = err.error?.description || err.message || "Top-up order creation failed";
    return res.status(statusCode).json({ success: false, message });
  }
};

export const verifyTopupPayment = async (req, res) => {
  try {
    const userId = req.user._id;
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({
        success: false,
        message: "Payment verification details are incomplete",
      });
    }

    const payment = await Payment.findOne({
      "razorpay.order.id": razorpay_order_id,
      itemType: "wallet_deposit",
    });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Top-up payment record not found",
      });
    }

    if (payment.user.toString() !== userId.toString()) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized payment verification request",
      });
    }

    if (payment.status === "success") {
      const existingUser = await User.findById(userId);
      return res.json({
        success: true,
        message: "Wallet top-up already verified",
        balance: existingUser?.walletBalance ?? 0,
      });
    }

    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    if (expectedSignature !== razorpay_signature) {
      payment.status = "failed";
      payment.razorpay.payment = req.body;
      payment.razorpay.status = "failed";
      payment.failureReason = "Signature mismatch";
      await payment.save();

      return res.status(400).json({
        success: false,
        message: "Invalid payment signature",
      });
    }

    const updatedPayment = await Payment.findOneAndUpdate(
      { _id: payment._id, status: { $ne: "success" } },
      {
        $set: {
          status: "success",
          "razorpay.payment": req.body,
          "razorpay.status": "captured",
        },
      },
      { new: true }
    );

    if (!updatedPayment) {
      const existingUser = await User.findById(userId);
      return res.json({
        success: true,
        message: "Wallet top-up already verified",
        balance: existingUser?.walletBalance ?? 0,
      });
    }

    const updatedUser = await User.findByIdAndUpdate(
      userId,
      { $inc: { walletBalance: payment.amount } },
      { new: true }
    );

    return res.json({
      success: true,
      message: `₹${payment.amount} added to wallet successfully`,
      balance: updatedUser?.walletBalance ?? 0,
    });
  } catch (err) {
    console.error("Verify top-up payment error:", err);
    return res.status(500).json({
      success: false,
      message: "Top-up payment verification failed",
    });
  }
};

// Direct simulated top-up is disabled for security; keep handler returning 400
export const topupWallet = async (_req, res) => {
  return res.status(400).json({
    success: false,
    message: "Direct simulated wallet top-up is disabled. Please pay via Razorpay.",
  });
};

/* ===============================
   6️⃣ WALLET WITHDRAWAL (PENDING -> ADMIN APPROVE/REJECT)
================================ */
export const withdrawWallet = async (req, res) => {
  try {
    const userId = req.user._id;
    const numericAmount = Number(req.body.amount);
    const cleanUpiId = String(req.body.upiId || "").trim();

    if (!Number.isFinite(numericAmount) || numericAmount < 500) {
      return res.status(400).json({
        success: false,
        message: "Minimum withdrawal amount is ₹500",
      });
    }
    if (!cleanUpiId || !cleanUpiId.includes("@")) {
      return res.status(400).json({
        success: false,
        message: "Valid UPI ID is required",
      });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    // Enforce 500 minimum for ambassadors
    if (user.isAmbassador && (user.walletBalance || 0) < 500) {
      return res.status(400).json({
        success: false,
        message: "Ambassadors can only withdraw when balance is at least ₹500",
      });
    }

    // Atomically hold/deduct balance so duplicate parallel requests cannot double-spend
    const updatedUser = await User.findOneAndUpdate(
      { _id: userId, walletBalance: { $gte: numericAmount } },
      { $inc: { walletBalance: -numericAmount } },
      { new: true }
    );

    if (!updatedUser) {
      return res.status(400).json({
        success: false,
        message: "Insufficient wallet balance",
      });
    }

    const payment = await Payment.create({
      user: userId,
      itemType: "wallet_withdrawal",
      itemId: userId,
      amount: numericAmount,
      paymentMethod: "upi",
      status: "pending",
      withdrawalDetails: {
        upiId: cleanUpiId,
      },
    });

    if (updatedUser.mobile) {
      try {
        const smsMessage = `Your withdrawal request of Rs.${numericAmount} to ${cleanUpiId} has been submitted and is pending admin approval.`;
        await sendCustomSms(updatedUser.mobile, smsMessage);
      } catch (_) {}
    }

    return res.json({
      success: true,
      message: `Withdrawal request of ₹${numericAmount} submitted and pending admin approval`,
      status: "pending",
      balance: updatedUser.walletBalance,
      data: payment,
    });
  } catch (err) {
    console.error("Wallet withdrawal error:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

/* ===============================
   7️⃣ ADMIN WITHDRAWAL MANAGEMENT
================================ */
export const getAdminWithdrawals = async (req, res) => {
  try {
    const { status = "all", search = "" } = req.query;

    const allRequests = await Payment.find({ itemType: "wallet_withdrawal" })
      .populate("user", "name email mobile walletBalance isAmbassador")
      .sort({ createdAt: -1 })
      .lean();

    const summary = {
      total: allRequests.length,
      pendingCount: 0,
      pendingAmount: 0,
      approvedCount: 0,
      approvedAmount: 0,
      rejectedCount: 0,
      rejectedAmount: 0,
    };

    for (const item of allRequests) {
      if (item.status === "pending") {
        summary.pendingCount += 1;
        summary.pendingAmount += Number(item.amount || 0);
      } else if (item.status === "success") {
        summary.approvedCount += 1;
        summary.approvedAmount += Number(item.amount || 0);
      } else if (item.status === "rejected") {
        summary.rejectedCount += 1;
        summary.rejectedAmount += Number(item.amount || 0);
      }
    }

    const q = String(search).trim().toLowerCase();
    const filtered = allRequests.filter((item) => {
      if (status && status !== "all" && item.status !== status) {
        return false;
      }
      if (!q) return true;

      const userName = String(item.user?.name || "").toLowerCase();
      const userEmail = String(item.user?.email || "").toLowerCase();
      const userMobile = String(item.user?.mobile || "").toLowerCase();
      const upiId = String(item.withdrawalDetails?.upiId || "").toLowerCase();
      const txRef = String(item.withdrawalDetails?.transactionRef || "").toLowerCase();

      return (
        userName.includes(q) ||
        userEmail.includes(q) ||
        userMobile.includes(q) ||
        upiId.includes(q) ||
        txRef.includes(q)
      );
    });

    return res.status(200).json({
      success: true,
      summary,
      data: filtered,
    });
  } catch (err) {
    console.error("Get admin withdrawals error:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

export const approveWithdrawal = async (req, res) => {
  try {
    const { transactionRef = "", adminNote = "" } = req.body || {};

    const updated = await Payment.findOneAndUpdate(
      { _id: req.params.id, itemType: "wallet_withdrawal", status: "pending" },
      {
        $set: {
          status: "success",
          "withdrawalDetails.transactionRef": String(transactionRef).trim(),
          "withdrawalDetails.adminNote": String(adminNote).trim(),
          "withdrawalDetails.processedAt": new Date(),
        },
      },
      { new: true }
    ).populate("user", "name email mobile walletBalance");

    if (!updated) {
      const existing = await Payment.findById(req.params.id);
      if (!existing || existing.itemType !== "wallet_withdrawal") {
        return res.status(404).json({ success: false, message: "Withdrawal request not found" });
      }
      return res.status(400).json({
        success: false,
        message: `Withdrawal request is already ${existing.status}`,
      });
    }

    if (updated.user?.mobile) {
      try {
        const upi = updated.withdrawalDetails?.upiId || "your UPI";
        const refPart = updated.withdrawalDetails?.transactionRef
          ? ` (Ref: ${updated.withdrawalDetails.transactionRef})`
          : "";
        await sendCustomSms(
          updated.user.mobile,
          `Your withdrawal of Rs.${updated.amount} to ${upi} has been approved${refPart}.`
        );
      } catch (_) {}
    }

    return res.status(200).json({
      success: true,
      message: "Withdrawal approved and marked as success",
      data: updated,
    });
  } catch (err) {
    console.error("Approve withdrawal error:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

export const rejectWithdrawal = async (req, res) => {
  try {
    const { adminNote = "Rejected by admin" } = req.body || {};
    const cleanNote = String(adminNote).trim() || "Rejected by admin";

    const updated = await Payment.findOneAndUpdate(
      { _id: req.params.id, itemType: "wallet_withdrawal", status: "pending" },
      {
        $set: {
          status: "rejected",
          failureReason: cleanNote,
          "withdrawalDetails.adminNote": cleanNote,
          "withdrawalDetails.processedAt": new Date(),
        },
      },
      { new: true }
    ).populate("user", "name email mobile walletBalance");

    if (!updated) {
      const existing = await Payment.findById(req.params.id);
      if (!existing || existing.itemType !== "wallet_withdrawal") {
        return res.status(404).json({ success: false, message: "Withdrawal request not found" });
      }
      return res.status(400).json({
        success: false,
        message: `Withdrawal request is already ${existing.status}`,
      });
    }

    const userId = updated.user?._id || updated.user;
    const refundedUser = await User.findByIdAndUpdate(
      userId,
      { $inc: { walletBalance: updated.amount } },
      { new: true }
    );

    if (updated.user?.mobile) {
      try {
        await sendCustomSms(
          updated.user.mobile,
          `Your withdrawal request of Rs.${updated.amount} was rejected. Rs.${updated.amount} has been refunded to your wallet.`
        );
      } catch (_) {}
    }

    return res.status(200).json({
      success: true,
      message: `Withdrawal rejected and ₹${updated.amount} refunded to user wallet`,
      data: updated,
      refundedBalance: refundedUser?.walletBalance ?? null,
    });
  } catch (err) {
    console.error("Reject withdrawal error:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

export const downloadTransactionSlip = async (req, res) => {
  try {
    const { id } = req.params;
    const payment = await Payment.findById(id);

    if (!payment) {
      return res.status(404).json({ success: false, message: "Transaction not found" });
    }

    const user = await User.findById(payment.user);
    const pdfBuffer = await generateSlipBuffer(payment, user);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=slip_${payment._id}.pdf`);
    res.send(pdfBuffer);
  } catch (err) {
    console.error("Download Slip Error:", err);
    res.status(500).json({ success: false, message: "Could not generate slip" });
  }
};

export const getMyPaymentHistory = async (req, res) => {
  try {
    const userId = req.user._id;
    const payments = await Payment.find({
      user: userId,
      status: { $ne: "created" }
    })
      .sort({ createdAt: -1 })
      .lean();
      
    // Attach item details for frontend
    for (let p of payments) {
      if (p.status === "failed") {
        p.failureReason = sanitizeFailureReason(p.failureReason, "Payment cancelled / failed");
      }
      p.itemDetails = { title: p.itemType.toUpperCase() };
      
      try {
        if (p.itemType === 'course') {
          const Course = mongoose.model('Course');
          const course = await Course.findById(p.itemId);
          if (course) p.itemDetails.title = course.title;
        } else if (p.itemType === 'ebook') {
          const Ebook = mongoose.model('Ebook');
          const ebook = await Ebook.findById(p.itemId);
          if (ebook) p.itemDetails.title = ebook.title;
        } else if (p.itemType === 'subscription') {
          const Subscription = mongoose.model('Subscription');
          const sub = await Subscription.findById(p.itemId);
          if (sub) p.itemDetails.title = sub.planType;
        } else if (p.itemType === 'job') {
          const Job = mongoose.model('Job');
          const job = await Job.findById(p.itemId);
          if (job) p.itemDetails.title = job.jobTitle;
        } else if (p.itemType === 'wallet_deposit') {
          p.itemDetails.title = "Wallet Top-up";
        } else if (p.itemType === 'wallet_withdrawal') {
          p.itemDetails.title = "Wallet Withdrawal";
        } else if (p.itemType === 'referral_reward') {
          p.itemDetails.title = "Referral Reward";
        }
      } catch (e) {
        // ignore errors if model not found
      }
    }

    return res.status(200).json({ success: true, data: payments });
  } catch (err) {
    console.error("Get Payment History Error:", err);
    return res.status(500).json({ success: false, message: "Could not fetch payment history" });
  }
};
