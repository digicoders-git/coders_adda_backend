import mongoose from "mongoose";

const blogSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, "Title is required"],
      trim: true,
    },
    slug: {
      type: String,
      trim: true,
      lowercase: true,
      unique: true,
      sparse: true,
    },
    description: {
      type: String,
      required: [true, "Description is required"],
    },
    category: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "BlogCategory",
      default: null,
    },
    tags: {
      type: [String],
      default: [],
    },
    faqs: {
      type: [
        {
          question: { type: String, trim: true, required: true },
          answer: { type: String, trim: true, required: true },
        },
      ],
      default: [],
    },
    views: {
      type: Number,
      default: 0,
    },
    image: {
      public_id: {
        type: String,
      },
      url: {
        type: String, // Cloudinary
      },
      localUrl: {
        type: String, // Local Server
      },
    },

    displayPlatform: {
      type: String,
      enum: ["both", "app", "website", "none"],
      default: "both",
    },
    isActive: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

export default mongoose.model("Blog", blogSchema);
