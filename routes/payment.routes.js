import express from "express";
import userAuth from "../middleware/userAuth.js";
import verifyAdminToken from "../middleware/verifyAdminToken.js";
import {
  createOrder,
  verifyPayment,
  recordPaymentFailure,
  payWithWallet,
  createTopupOrder,
  verifyTopupPayment,
  topupWallet,
  withdrawWallet,
  getAdminWithdrawals,
  approveWithdrawal,
  rejectWithdrawal,
  downloadTransactionSlip,
  getMyPaymentHistory,
} from "../controllers/payment.controller.js";
import { freeEnroll } from "../controllers/enroll.controller.js";

const paymentRoute = express.Router();

paymentRoute.post("/create-order", userAuth, createOrder);
paymentRoute.post("/verify", userAuth, verifyPayment);
paymentRoute.post("/record-failure", userAuth, recordPaymentFailure);
paymentRoute.post("/free", userAuth, freeEnroll);
paymentRoute.post("/wallet-pay", userAuth, payWithWallet);
paymentRoute.post("/topup/create-order", userAuth, createTopupOrder);
paymentRoute.post("/topup/verify", userAuth, verifyTopupPayment);
paymentRoute.post("/topup", userAuth, topupWallet);
paymentRoute.post("/withdraw", userAuth, withdrawWallet);
paymentRoute.get("/slip/:id", downloadTransactionSlip);
paymentRoute.get("/history", userAuth, getMyPaymentHistory);

// Admin Withdrawal Management
paymentRoute.get("/admin/withdrawals", verifyAdminToken, getAdminWithdrawals);
paymentRoute.patch("/admin/withdrawals/:id/approve", verifyAdminToken, approveWithdrawal);
paymentRoute.patch("/admin/withdrawals/:id/reject", verifyAdminToken, rejectWithdrawal);

export default paymentRoute;
