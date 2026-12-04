import Lecture from "../models/lecture.model.js";
import UserProgress from "../models/UserProgress.js";

/**
 * Parse duration string ("10 min", "1:20:30", "05:20", "10") into seconds.
 */
export const parseDuration = (hms) => {
  if (!hms) return 0;
  if (typeof hms !== "string") return 0;
  const time = hms.toLowerCase();

  if (time.includes("min")) {
    return (parseInt(time, 10) || 0) * 60;
  }

  const parts = time.split(":");
  if (parts.length === 3) {
    return (+parts[0] || 0) * 3600 + (+parts[1] || 0) * 60 + (+parts[2] || 0);
  }
  if (parts.length === 2) {
    return (+parts[0] || 0) * 60 + (+parts[1] || 0);
  }
  return parseInt(time, 10) || 0;
};

/**
 * Compute course progress strictly from active uploaded video lectures (`contentType: "video"`).
 * PDFs, notes, live streams, YouTube/Zoom links, webinars, and tests are excluded.
 */
export const calculateCourseVideoProgress = (videoLectures = [], userProgressDocs = []) => {
  const totalVideos = videoLectures.length;
  if (totalVideos === 0) {
    return {
      progress: 0,
      watchedSeconds: 0,
      totalDuration: 0,
      completedVideos: 0,
      totalVideos: 0,
      isCourseCompleted: false
    };
  }

  const progressByLecture = new Map();
  for (const doc of userProgressDocs) {
    if (doc?.lecture) {
      progressByLecture.set(doc.lecture.toString(), doc);
    }
  }

  let totalDuration = 0;
  let rawWatchedSeconds = 0;
  let effectiveWatchedSeconds = 0;
  let completedVideos = 0;
  let fractionSum = 0;
  let allHaveDuration = true;

  for (const lecture of videoLectures) {
    const prog = progressByLecture.get(lecture._id.toString());
    const lecDur = parseDuration(lecture.duration) || prog?.durationSeconds || 0;
    const rawWatched = prog?.watchedSeconds || 0;
    const isCompleted = Boolean(prog?.isCompleted);

    if (lecDur <= 0) {
      allHaveDuration = false;
    } else {
      totalDuration += lecDur;
    }

    rawWatchedSeconds += lecDur > 0 ? Math.min(rawWatched, lecDur) : rawWatched;

    if (isCompleted) {
      completedVideos += 1;
      effectiveWatchedSeconds += lecDur;
      fractionSum += 1;
    } else if (lecDur > 0) {
      const clamped = Math.min(rawWatched, lecDur);
      effectiveWatchedSeconds += clamped;
      fractionSum += clamped / lecDur;
    }
  }

  const isCourseCompleted = completedVideos >= totalVideos;

  let progress = 0;
  if (isCourseCompleted) {
    progress = 100;
  } else if (allHaveDuration && totalDuration > 0) {
    progress = Math.min(99, Math.round((effectiveWatchedSeconds / totalDuration) * 100));
  } else {
    progress = Math.min(99, Math.round((fractionSum / totalVideos) * 100));
  }

  return {
    progress,
    watchedSeconds: rawWatchedSeconds,
    totalDuration,
    completedVideos,
    totalVideos,
    isCourseCompleted
  };
};

/**
 * Fetch active uploaded video lectures + user progress for a course and compute stats.
 */
export const getUserCourseVideoProgress = async (userId, courseId) => {
  const videoLectures = await Lecture.find({
    course: courseId,
    isActive: true,
    contentType: "video"
  })
    .select("_id duration")
    .lean();

  if (videoLectures.length === 0) {
    return calculateCourseVideoProgress([], []);
  }

  const videoIds = videoLectures.map((l) => l._id);
  const userProgressDocs = await UserProgress.find({
    user: userId,
    course: courseId,
    lecture: { $in: videoIds }
  })
    .select("lecture watchedSeconds durationSeconds isCompleted")
    .lean();

  return calculateCourseVideoProgress(videoLectures, userProgressDocs);
};
