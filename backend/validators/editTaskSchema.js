import { z } from "zod";

const editTaskSchema = z.object({

    title: z.string("Title must be a string")
        .min(2, "Title must be at least 2 characters")
        .max(100, "Title cannot exceed 100 characters")
        .optional(),

    description: z.string("Description must be a string")
        .min(10, "Description must be at least 10 characters")
        .max(200, "Description cannot exceed 200 characters")
        .optional(),

    reward: z.number("Reward must be a number")
        .min(10, "Reward must be at least 10")
        .optional()

}).refine(
    (data) => {
        return Object.keys(data).length > 0;
    },
    {
        message: "Provide at least one of title, description or reward to update",
        path: ["title"]
    }
);

export default editTaskSchema;
