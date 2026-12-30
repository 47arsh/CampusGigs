import { db } from "../config/db.js";
import { createAndEmitNotification } from "./notificationService.js";
import { logger } from "../utils/logger.js";

// Submissions left unconfirmed by the poster are auto-completed on the next read
// instead of running a background job.
const AUTO_CONFIRM_MS = 72 * 60 * 60 * 1000;
const SWEEP_LIMIT = 20;

const autoConfirmStaleTasks = async ({ io } = {}) => {
    const cutoff = new Date(Date.now() - AUTO_CONFIRM_MS);

    let staleTasks;

    try {
        staleTasks = await db.task.findMany({
            where: { status: "submitted", submittedAt: { lte: cutoff } },
            select: { id: true }, take: SWEEP_LIMIT
        });
    } catch (error) {
        logger.error("Failed to query stale submitted tasks", {
            name: error.name,
            message: error.message
        });
        return;
    }

    for (const staleTask of staleTasks) {
        try {
            const [confirmedTask] = await db.task.updateManyAndReturn({
                where: { id: staleTask.id, status: "submitted", submittedAt: { lte: cutoff } },
                data: { status: "completed" }
            });

            if (!confirmedTask || !confirmedTask.assignedToId) {
                continue;
            }

            await createAndEmitNotification({
                recipient: confirmedTask.assignedToId,
                type: "task_completed",
                message: `The task "${confirmedTask.title}" was auto-completed after 72 hours without poster confirmation.`,
                task: confirmedTask.id,
                io
            });
        } catch (error) {
            logger.error("Failed to auto-confirm a submitted task", {
                task: staleTask.id,
                name: error.name,
                message: error.message
            });
        }
    }
};

export { autoConfirmStaleTasks, AUTO_CONFIRM_MS };
