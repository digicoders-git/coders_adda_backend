import mongoose from "mongoose";
import Blog from "../models/blog.model.js";
import BlogCategory from "../models/blogCategory.model.js";
import fs from "fs";
import path from "path";

const BASE_URL = process.env.BASE_URL || "http://localhost:3900";

const formatSlug = (value = "") =>
  String(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

const generateUniqueSlug = async (rawSlug, fallbackTitle, excludeId = null) => {
  const base = formatSlug(rawSlug) || formatSlug(fallbackTitle) || `blog-${Date.now()}`;
  let candidate = base;
  let suffix = 2;

  while (true) {
    const query = excludeId
      ? { slug: candidate, _id: { $ne: excludeId } }
      : { slug: candidate };
    const exists = await Blog.exists(query);
    if (!exists) return candidate;
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
};

const parseTags = (rawTags) => {
  if (!rawTags) return [];
  let list = [];
  if (Array.isArray(rawTags)) {
    list = rawTags;
  } else if (typeof rawTags === "string") {
    const trimmed = rawTags.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) list = parsed;
      } catch {
        list = trimmed.split(",");
      }
    } else {
      list = trimmed.split(",");
    }
  }
  const seen = new Set();
  const cleaned = [];
  for (const item of list) {
    const tag = String(item || "").trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      cleaned.push(tag);
    }
  }
  return cleaned;
};

const parseFaqs = (rawFaqs) => {
  if (!rawFaqs) return [];
  let list = [];
  if (Array.isArray(rawFaqs)) {
    list = rawFaqs;
  } else if (typeof rawFaqs === "string") {
    const trimmed = rawFaqs.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return [];
    }
  }
  return list
    .map((item) => ({
      question: String(item?.question || "").trim(),
      answer: String(item?.answer || "").trim(),
    }))
    .filter((item) => item.question && item.answer);
};

/* ================= CREATE ================= */
export const createBlog = async (req, res) => {
  try {
    const { title, description, displayPlatform, status, category, slug, tags, faqs } = req.body;

    if (!category) {
      return res.status(400).json({
        success: false,
        message: "Blog category is required",
      });
    }

    const existingCategory = await BlogCategory.findById(category);
    if (!existingCategory) {
      return res.status(404).json({
        success: false,
        message: "Selected blog category not found",
      });
    }

    const uniqueSlug = await generateUniqueSlug(slug, title);
    const parsedTags = parseTags(tags);
    const parsedFaqs = parseFaqs(faqs);

    let image = {};
    if (req.file) {
      const localUrl = `${BASE_URL}/uploads/blogs/${req.file.filename}`;
      image = {
        url: localUrl,
        localUrl: localUrl,
        public_id: req.file.filename
      };
    }

    const blog = await Blog.create({
      title,
      slug: uniqueSlug,
      description,
      category,
      tags: parsedTags,
      faqs: parsedFaqs,
      image,
      displayPlatform: displayPlatform || "both",
      isActive: status === "Active" || status === true || status === "true" ? true : false
    });

    await blog.populate("category", "name isActive");

    return res.status(201).json({
      success: true,
      message: "Blog created successfully",
      blog
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message
    });
  }
};

/* ================= GET ALL ================= */
export const getAllBlogs = async (req, res) => {
  try {
    const { page = 1, limit = 10, search, isActive, displayPlatform, targetPlatform, category, tag } = req.query;
    let filter = {};

    if (search) {
      filter.$or = [
        { title: { $regex: search, $options: "i" } },
        { slug: { $regex: search, $options: "i" } },
        { tags: { $regex: search, $options: "i" } },
      ];
    }

    if (category) {
      filter.category = category;
    }

    if (tag) {
      filter.tags = { $regex: `^${String(tag).trim()}$`, $options: "i" };
    }

    if (targetPlatform === "website") {
      filter.displayPlatform = { $in: ["both", "website"] };
    } else if (targetPlatform === "app") {
      filter.displayPlatform = { $in: ["both", "app"] };
    } else if (displayPlatform) {
      filter.displayPlatform = displayPlatform;
    }

    if (isActive !== undefined) {
      filter.isActive = isActive === "true" || isActive === true;
    }

    const blogs = await Blog.find(filter)
      .populate("category", "name isActive")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(Number(limit));

    const total = await Blog.countDocuments(filter);

    return res.status(200).json({
      success: true,
      total,
      data: blogs
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message
    });
  }
};

/* ================= GET SINGLE ================= */
export const getSingleBlog = async (req, res) => {
  try {
    const param = String(req.params.id || "").trim();
    const query = mongoose.Types.ObjectId.isValid(param)
      ? { $or: [{ _id: param }, { slug: param.toLowerCase() }] }
      : { slug: param.toLowerCase() };

    const blog = await Blog.findOneAndUpdate(
      query,
      { $inc: { views: 1 } },
      { new: true }
    ).populate("category", "name isActive");
    if (!blog) {
      return res.status(404).json({ success: false, message: "Blog not found" });
    }
    return res.status(200).json({ success: true, data: blog });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Internal Server Error" });
  }
};

/* ================= UPDATE ================= */
export const updateBlog = async (req, res) => {
  try {
    const { title, description, status, displayPlatform, category, slug, tags, faqs } = req.body;
    let blog = await Blog.findById(req.params.id);

    if (!blog) {
      return res.status(404).json({ success: false, message: "Blog not found" });
    }

    let updateData = {};
    if (title !== undefined) updateData.title = title;
    if (description !== undefined) updateData.description = description;
    if (displayPlatform !== undefined) updateData.displayPlatform = displayPlatform;
    if (status !== undefined) {
      updateData.isActive = status === "Active" || status === true || status === "true";
    }
    if (slug !== undefined) {
      updateData.slug = await generateUniqueSlug(slug, title || blog.title, req.params.id);
    } else if (!blog.slug && (title || blog.title)) {
      updateData.slug = await generateUniqueSlug("", title || blog.title, req.params.id);
    }
    if (tags !== undefined) {
      updateData.tags = parseTags(tags);
    }
    if (faqs !== undefined) {
      updateData.faqs = parseFaqs(faqs);
    }
    if (category !== undefined && category !== "") {
      const existingCategory = await BlogCategory.findById(category);
      if (!existingCategory) {
        return res.status(404).json({
          success: false,
          message: "Selected blog category not found",
        });
      }
      updateData.category = category;
    }

    if (req.file) {
      // Delete old local file if exists
      if (blog.image?.public_id) {
        const oldPath = path.resolve("uploads/blogs", blog.image.public_id);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      }

      const localUrl = `${BASE_URL}/uploads/blogs/${req.file.filename}`;
      updateData.image = {
        url: localUrl,
        localUrl: localUrl,
        public_id: req.file.filename
      };
    }

    blog = await Blog.findByIdAndUpdate(req.params.id, updateData, { new: true })
      .populate("category", "name isActive");

    return res.status(200).json({
      success: true,
      message: "Blog updated successfully",
      data: blog
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message
    });
  }
};

/* ================= DELETE ================= */
export const deleteBlog = async (req, res) => {
  try {
    const blog = await Blog.findById(req.params.id);
    if (!blog) {
      return res.status(404).json({ success: false, message: "Blog not found" });
    }

    if (blog.image?.public_id) {
      const imagePath = path.resolve("uploads/blogs", blog.image.public_id);
      if (fs.existsSync(imagePath)) fs.unlinkSync(imagePath);
    }

    await Blog.findByIdAndDelete(req.params.id);

    return res.status(200).json({
      success: true,
      message: "Blog deleted successfully"
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error"
    });
  }
};

/* ================= TOGGLE STATUS ================= */
export const toggleBlogStatus = async (req, res) => {
  try {
    const blog = await Blog.findById(req.params.id);
    if (!blog) return res.status(404).json({ success: false, message: "NotFound" });

    blog.isActive = !blog.isActive;
    await blog.save();

    return res.status(200).json({ success: true, isActive: blog.isActive });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Internal Server Error" });
  }
};

/* ================= UPLOAD INLINE IMAGE (TINYMCE) ================= */
export const uploadBlogInlineImage = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Image file is required",
      });
    }

    const localUrl = `${BASE_URL}/uploads/blogs/${req.file.filename}`;
    return res.status(200).json({
      success: true,
      location: localUrl,
      url: localUrl,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to upload inline image",
      error: error.message,
    });
  }
};
