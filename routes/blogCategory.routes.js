import express from "express";
import {
  createBlogCategory,
  updateBlogCategory,
  deleteBlogCategory,
  getSingleBlogCategory,
  getAllBlogCategories,
} from "../controllers/blogCategory.controller.js";

const blogCategoryRoutes = express.Router();

blogCategoryRoutes.post("/create", createBlogCategory);
blogCategoryRoutes.get("/get", getAllBlogCategories);
blogCategoryRoutes.get("/get/:id", getSingleBlogCategory);
blogCategoryRoutes.put("/update/:id", updateBlogCategory);
blogCategoryRoutes.delete("/delete/:id", deleteBlogCategory);

export default blogCategoryRoutes;
