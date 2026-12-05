import mongoose from "mongoose";

const paymentSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },

    itemType: {
      type: String,
      enum: ["course", "ebook", "job", "subscription", "lecture", "referral_reward", "wallet_withdrawal", "wallet_deposit"],
      required: true
    },

    itemId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true
    },

    paymentMethod: {
      type: String,
      enum: ["razorpay", "wallet", "system", "upi", "razorpay_simulated"],
      default: "razorpay"
    },

    amount: { type: Number, required: true },

    // 🔥 Razorpay ka poora response
    razorpay: {
      order: { type: Object },        // create order response
      payment: { type: Object },      // payment success/fail response
      webhook: { type: Object },      // future use
      status: { type: String }
    },

    status: {
      type: String,
      enum: ["created", "pending", "success", "rejected", "failed"],
      default: "created"
    },

    failureReason: { type: String },
    withdrawalDetails: {
      upiId: { type: String, trim: true, default: "" },
      transactionRef: { type: String, trim: true, default: "" },
      adminNote: { type: String, trim: true, default: "" },
      processedAt: { type: Date }
    },
    coupon: {
      code: String,
      discountAmount: Number
    }
  },
  { timestamps: true }
);

// Indexes for faster aggregation and filtering
paymentSchema.index({ status: 1, createdAt: -1 });
paymentSchema.index({ createdAt: -1 });
paymentSchema.index({ itemType: 1 });

export default mongoose.model("Payment", paymentSchema);
