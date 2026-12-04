import { z } from "zod";

const cancelTaskSchema = z.object({

    reason: z.string("Cancel reason must be a string")
        .max(300, "Cancel reason cannot exceed 300 characters")
        .optional()

});

export default cancelTaskSchema;
