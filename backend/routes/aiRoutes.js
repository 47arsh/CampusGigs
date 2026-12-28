import express from "express";
import { chatWithAi, runAiAgent } from "../controllers/aiController.js";
import { authMiddleware } from "../middleware/authMiddleware.js";
import { enforceAgentDailyLimit } from "../middleware/agentDailyLimit.js";
import { aiLimiter, agentAiLimiter } from "../middleware/rateLimiters.js";
import validate from "../middleware/validateMiddleware.js";
import aiChatSchema, { aiAgentSchema } from "../validators/aiValidator.js";

const router = express.Router();

router.post("/chat", aiLimiter, authMiddleware, validate({ body: aiChatSchema }), chatWithAi);
router.post(
    "/agent",
    authMiddleware,
    validate({ body: aiAgentSchema }),
    agentAiLimiter,
    enforceAgentDailyLimit,
    runAiAgent
);

export default router;
