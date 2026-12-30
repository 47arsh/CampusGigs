import { db } from "../config/db.js";
import { newId, reviewResponse } from "../utils/records.js";
import { createAndEmitNotification } from "../services/notificationService.js";
import { autoConfirmStaleTasks } from "../services/taskLifecycle.js";

const createReview = async (req, res, next) => {
    try {
        await autoConfirmStaleTasks({ io: req.app.get("io") });

        const taskId = req.params.id;
        const reviewerId = req.user.userId;
        const { rating, comment } = req.body;

        const task = await db.task.findUnique({ where: { id: taskId } });

        if (!task) {
            return res.status(404).json({
                message: "Task not found"
            });
        }

        if (task.status !== "completed") {
            return res.status(400).json({
                message: "Only completed tasks can be reviewed"
            });
        }

        const creatorId = task.createdById;
        const assigneeId = task.assignedToId;

        let revieweeId = null;

        if (creatorId === reviewerId) {
            revieweeId = assigneeId;
        } else if (assigneeId && assigneeId === reviewerId) {
            revieweeId = creatorId;
        }

        if (!revieweeId) {
            return res.status(403).json({
                message: "Only task participants can review this task"
            });
        }

        const review = await db.$transaction(async (tx) => {
            const created = await tx.review.create({ data: {
                id: newId(), taskId, reviewerId, revieweeId, rating, comment: comment || undefined
            } });
            await tx.user.update({
                where: { id: revieweeId },
                data: { ratingSum: { increment: rating }, ratingCount: { increment: 1 } }
            });
            return created;
        });
        const reviewer = await db.user.findUnique({ where: { id: reviewerId }, select: { name: true } });
        await createAndEmitNotification({
            recipient: revieweeId,
            type: "review_received",
            message: `${reviewer?.name || "A student"} left you a ${rating}-star review.`,
            task: task.id,
            io: req.app.get("io")
        });

        res.status(201).json({
            message: "Review submitted successfully",
            review: reviewResponse(review)
        });
    } catch (error) {
        if (error.code === "P2002") {
            return res.status(409).json({
                message: "You already reviewed this task"
            });
        }

        next(error);
    }
};

export { createReview };
