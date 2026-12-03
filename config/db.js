import dns from "dns";
import mongoose from "mongoose";

const isSrvDnsError = (err) => {
  const msg = err?.message || "";
  return (
    msg.includes("querySrv") ||
    err?.code === "ECONNREFUSED" ||
    err?.code === "ETIMEOUT" ||
    err?.code === "ESERVFAIL"
  );
};

const connectDB = async () => {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is missing");

  const options = {
    serverSelectionTimeoutMS: 15000,
    autoIndex: true,
  };

  try {
    await mongoose.connect(uri, options);
    console.log("Database connected...");
  } catch (err) {
    // Fallback to public DNS resolvers when local DNS blocks/refuses SRV lookups on Windows/ISPs
    if (uri.startsWith("mongodb+srv://") && isSrvDnsError(err)) {
      console.warn("⚠️ Default DNS SRV lookup failed, retrying with public DNS (8.8.8.8, 1.1.1.1)...");
      dns.setServers(["8.8.8.8", "1.1.1.1"]);
      await mongoose.connect(uri, options);
      console.log("Database connected...");
      return;
    }

    console.error("❌ Database connection error:", err.message);
    throw err;
  }
};

export default connectDB;
