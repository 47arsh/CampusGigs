import { z } from "zod";

const titleSchema = z.string("Title is required")
    .min(2, "Title must be at least 2 characters")
    .max(100, "Title cannot exceed 100 characters");

const descriptionSchema = z.string("Description is required")
    .min(10, "Description must be at least 10 characters")
    .max(200, "Description cannot exceed 200 characters");

const rewardSchema = z.number("Reward must be a number")
    .min(10, "Reward must be at least 10");

const createTaskSchema = z.object({
    title: titleSchema,
    description: descriptionSchema,
    reward: rewardSchema,

    pickupLocation: z.string("Pickup location is required")
        .min(1, "Pickup location is required")
        .max(100, "Pickup location cannot exceed 100 characters"),

    dropLocation: z.string("Drop location is required")
        .min(1, "Drop location is required")
        .max(100, "Drop location cannot exceed 100 characters"),

    deadline: z.coerce.date()
        .refine((value) => value.getTime() > Date.now(), "Deadline must be in the future")
        .optional()
});

const updateTaskSchema = z.object({
    title: titleSchema.optional(),
    description: descriptionSchema.optional(),
    reward: rewardSchema.optional()
}).refine(
    (data) => Object.keys(data).length > 0,
    { message: "Provide at least one field to update" }
);

const cancelTaskSchema = z.object({
    reason: z.string()
        .trim()
        .max(200, "Reason cannot exceed 200 characters")
        .optional()
}).default({});

export { updateTaskSchema, cancelTaskSchema };
export default createTaskSchema;
