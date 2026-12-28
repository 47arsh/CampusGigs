import { z } from "zod";

const aiChatSchema = z.object({
    message: z.string("Message is required")
        .trim()
        .min(1, "Message is required")
        .max(2000, "Message cannot exceed 2000 characters")
});

const isNamedTimeZone = (value) => {
    if (!/^[a-z]/i.test(value)) return false;
    try {
        new Intl.DateTimeFormat("en", { timeZone: value });
        return true;
    } catch (error) {
        if (error instanceof RangeError) return false;
        throw error;
    }
};

const agentMessageSchema = z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().min(1).refine(
        (content) => [...content].length <= 2000,
        "Message cannot exceed 2000 characters"
    )
});

const aiAgentSchema = z.object({
    history: z.array(agentMessageSchema).min(1).max(10).refine((history) => {
        const last = history.at(-1);
        return last?.role === "user" && last.content.trim().length > 0;
    }, "History must end with a nonblank user message"),
    timezone: z.string().min(1).max(100).refine(isNamedTimeZone, "Use a valid IANA timezone")
});

export { aiAgentSchema };
export default aiChatSchema;
