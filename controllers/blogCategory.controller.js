import BlogCategory from "../models/blogCategory.model.js";
import Blog from "../models/blog.model.js";

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ================= CREATE ================= */
export const createBlogCategory = async (req, res) => {
  try {
    const trimmedName = req.body.name?.trim();

    if (!trimmedName) {
      return res.status(400).json({
        success: false,
        message: "Category name is required",
      });
    }

    const exist = await BlogCategory.findOne({
      name: { $regex: `^${escapeRegex(trimmedName)}$`, $options: "i" },
    });
    if (exist) {
      return res.status(400).json({
        success: false,
        message: "Blog category already exists",
      });
    }

    const category = await BlogCategory.create({ name: trimmedName });

    return res.status(201).json({
      success: true,
      message: "Blog category created successfully",
      data: category,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

/* ================= UPDATE ================= */
export const updateBlogCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, isActive } = req.body;

    const category = await BlogCategory.findById(id);
    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Blog category not found",
      });
    }

    if (name !== undefined) {
      const trimmedName = name.trim();
      if (!trimmedName) {
        return res.status(400).json({
          success: false,
          message: "Category name cannot be empty",
        });
      }
      const duplicate = await BlogCategory.findOne({
        _id: { $ne: id },
        name: { $regex: `^${escapeRegex(trimmedName)}$`, $options: "i" },
      });
      if (duplicate) {
        return res.status(400).json({
          success: false,
          message: "Blog category already exists",
        });
      }
      category.name = trimmedName;
    }

    if (isActive !== undefined) {
      category.isActive = isActive;
    }

    await category.save();

    return res.json({
      success: true,
      message: "Blog category updated successfully",
      data: category,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

/* ================= DELETE ================= */
export const deleteBlogCategory = async (req, res) => {
  try {
    const { id } = req.params;

    const category = await BlogCategory.findById(id);
    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Blog category not found",
      });
    }

    const linkedBlogsCount = await Blog.countDocuments({ category: id });
    if (linkedBlogsCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete: ${linkedBlogsCount} blog(s) are using this category`,
      });
    }

    await category.deleteOne();

    return res.json({
      success: true,
      message: "Blog category deleted successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

/* ================= GET SINGLE ================= */
export const getSingleBlogCategory = async (req, res) => {
  try {
    const category = await BlogCategory.findById(req.params.id);
    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Blog category not found",
      });
    }

    return res.json({ success: true, data: category });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

/* ================= GET ALL ================= */
export const getAllBlogCategories = async (req, res) => {
  try {
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    const { search, isActive } = req.query;
    const filter = {};

    if (search) {
      filter.name = { $regex: escapeRegex(search), $options: "i" };
    }

    if (isActive !== undefined) {
      filter.isActive = isActive === "true";
    }

    const [total, countAll, countActive, countInactive, categories] = await Promise.all([
      BlogCategory.countDocuments(filter),
      BlogCategory.countDocuments({}),
      BlogCategory.countDocuments({ isActive: true }),
      BlogCategory.countDocuments({ isActive: false }),
      BlogCategory.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    ]);

    return res.json({
      success: true,
      total,
      countAll,
      countActive,
      countInactive,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      data: categories,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};
