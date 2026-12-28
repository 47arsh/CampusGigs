import mongoose from "mongoose";

const aiAgentUsageSchema = new mongoose.Schema({
    _id: String,
    count: { type: Number, required: true },
    expiresAt: { type: Date, required: true }
}, { versionKey: false });

aiAgentUsageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("AiAgentUsage", aiAgentUsageSchema);
