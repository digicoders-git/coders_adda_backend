import SubscriptionPurchase from "../models/subscriptionPurchase.model.js";

const DATE_MATCH_TOLERANCE_MS = 60 * 1000;

const datesClose = (a, b) => {
  if (!a || !b) return false;
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) <= DATE_MATCH_TOLERANCE_MS;
};

/**
 * Returns true only when a user's purchaseSubscriptions entry is active and not expired.
 */
export const isSubscriptionEntryActive = (subItem, now = new Date()) => {
  if (!subItem || !subItem.subscription) return false;
  const status = (subItem.status || "active").toLowerCase();
  if (status !== "active") return false;
  if (subItem.endDate && new Date(subItem.endDate) <= now) return false;
  return true;
};

/**
 * Reconciles User.purchaseSubscriptions entries with SubscriptionPurchase records
 * (handling legacy records cancelled before status was mirrored onto User.purchaseSubscriptions).
 */
export const syncUserSubscriptionsWithPurchases = async (user, userId) => {
  if (!user || !Array.isArray(user.purchaseSubscriptions) || user.purchaseSubscriptions.length === 0) {
    return;
  }

  const targetUserId = userId || user._id;
  if (!targetUserId) return;

  const purchaseRecords = await SubscriptionPurchase.find({ user: targetUserId })
    .select("subscription startDate endDate status")
    .sort({ updatedAt: -1, createdAt: -1 })
    .lean();

  const now = new Date();

  for (const subItem of user.purchaseSubscriptions) {
    const rawSubId = subItem?.subscription?._id || subItem?.subscription;
    const subId = rawSubId ? rawSubId.toString() : "";
    if (!subId) continue;

    // Respect explicit non-active status already recorded on User.purchaseSubscriptions
    if (subItem.status === "cancelled" || subItem.status === "expired") {
      continue;
    }

    const matchingRecords = purchaseRecords.filter(
      (rec) => rec.subscription && rec.subscription.toString() === subId
    );

    const exactMatch = matchingRecords.find(
      (rec) => datesClose(rec.startDate, subItem.startDate) && datesClose(rec.endDate, subItem.endDate)
    );

    const endMatch = exactMatch || matchingRecords.find((rec) => datesClose(rec.endDate, subItem.endDate));
    const latestMatch = endMatch || matchingRecords[0];

    let resolvedStatus = subItem.status || "active";
    if (latestMatch && (latestMatch.status === "cancelled" || latestMatch.status === "expired")) {
      resolvedStatus = latestMatch.status;
    } else if (subItem.endDate && new Date(subItem.endDate) <= now) {
      resolvedStatus = "expired";
    }

    subItem.status = resolvedStatus;
  }
};

/**
 * Merges includedCourses from active (non-cancelled, non-expired) subscriptions into user.purchaseCourses in memory.
 */
export const mergeActiveSubscriptionCourses = (user, now = new Date()) => {
  if (!user || !Array.isArray(user.purchaseSubscriptions)) return;

  user.purchaseSubscriptions.forEach((sub) => {
    if (isSubscriptionEntryActive(sub, now) && Array.isArray(sub.subscription?.includedCourses)) {
      sub.subscription.includedCourses.forEach((courseId) => {
        if (!user.purchaseCourses.some((id) => id.toString() === courseId.toString())) {
          user.purchaseCourses.push(courseId);
        }
      });
    }
  });
};
