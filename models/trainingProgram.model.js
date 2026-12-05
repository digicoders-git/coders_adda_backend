import mongoose from "mongoose";

const trainingProgramSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    trainingType: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TrainingType",
      default: null,
    },
    type: {
      type: String,
      default: "custom",
      trim: true,
    },
    typeName: {
      type: String,
      default: "",
      trim: true,
    },
    description: {
      type: String,
      required: true,
      trim: true,
    },
    duration: {
      type: String,
      required: true,
      trim: true,
    },
    location: {
      type: String,
      default: "Online & Offline",
      trim: true,
    },
    price: {
      type: String,
      default: "",
      trim: true,
    },
    startDate: {
      type: String,
      default: "",
      trim: true,
    },
    endDate: {
      type: String,
      default: "",
      trim: true,
    },
    image: {
      url: { type: String, default: "" },
      localUrl: { type: String, default: "" },
      public_id: { type: String, default: "" },
    },
    technologies: {
      type: [String],
      default: [],
    },
    isFeatured: {
      type: Boolean,
      default: false,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    displayOrder: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

export default mongoose.model("TrainingProgram", trainingProgramSchema);
