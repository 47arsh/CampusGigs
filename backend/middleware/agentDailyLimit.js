import { env } from "../config/env.js";
import { db } from "../config/db.js";

const enforceAgentDailyLimit = async (req, res, next) => {
    const now = new Date(Date.now());
    const day = now.toISOString().slice(0, 10);
    const expiresAt = new Date(now);
    expiresAt.setUTCHours(24, 0, 0, 0);
    const id = `${req.user.userId.toLowerCase()}:${day}`;

    await db.aiAgentUsage.deleteMany({ where: { expiresAt: { lte: now } } });
    const affected = await db.$executeRaw`
        INSERT INTO "AiAgentUsage" ("id", "count", "expiresAt") VALUES (${id}, 1, ${expiresAt})
        ON CONFLICT ("id") DO UPDATE SET "count" = "AiAgentUsage"."count" + 1
        WHERE "AiAgentUsage"."count" < ${env.AI_AGENT_DAILY_LIMIT}
    `;

    if (affected === 0) {
        res.set("Retry-After", String(Math.ceil((expiresAt - now) / 1000)));
        return res.status(429).json({
            status: 429,
            message: "Daily AI agent limit reached. Try again after midnight UTC."
        });
    }
    return next();
};

export { enforceAgentDailyLimit };
