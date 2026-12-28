import { env } from "../config/env.js";
import AiAgentUsage from "../models/AiAgentUsage.js";

const enforceAgentDailyLimit = async (req, res, next) => {
    const now = new Date(Date.now());
    const day = now.toISOString().slice(0, 10);
    const expiresAt = new Date(now);
    expiresAt.setUTCHours(24, 0, 0, 0);

    // Increment by user and day in one operation so concurrent requests share one quota.
    const previous = await AiAgentUsage.findOneAndUpdate(
        { _id: `${req.user.userId.toLowerCase()}:${day}` },
        { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
        { upsert: true, returnDocument: "before" }
    ).lean();

    if ((previous?.count ?? 0) >= env.AI_AGENT_DAILY_LIMIT) {
        res.set("Retry-After", String(Math.ceil((expiresAt - now) / 1000)));
        return res.status(429).json({
            status: 429,
            message: "Daily AI agent limit reached. Try again after midnight UTC."
        });
    }

    return next();
};

export { enforceAgentDailyLimit };
