import { db } from "../config/db.js";
import { newestFirst } from "../utils/records.js";
import { autoConfirmStaleTasks } from "../services/taskLifecycle.js";

const getUserProfile = async (req, res, next) => {
    try {
        await autoConfirmStaleTasks({ io: req.app.get("io") });

        const { id } = req.params;

        const user = await db.user.findUnique({ where: { id } });

        if (!user) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        const [completedTasks, reviews] = await Promise.all([
            db.task.count({ where: { assignedToId: user.id, status: "completed" } }),
            db.review.findMany({
                where: { revieweeId: user.id }, orderBy: newestFirst, take: 10,
                include: { reviewer: { select: { id: true, name: true } } }
            })
        ]);

        const average = user.ratingCount
            ? Math.round((user.ratingSum / user.ratingCount) * 10) / 10
            : null;

        res.status(200).json({
            message: "Profile fetched successfully",
            profile: {
                _id: user.id,
                name: user.name,
                joinedAt: user.createdAt,
                completedTasks,
                rating: {
                    average,
                    count: user.ratingCount
                },
                reviews: reviews.map((review) => ({
                    _id: review.id,
                    rating: review.rating,
                    comment: review.comment ?? undefined,
                    createdAt: review.createdAt,
                    reviewer: review.reviewer
                        ? { _id: review.reviewer.id, name: review.reviewer.name }
                        : null
                }))
            }
        });
    } catch (error) {
        next(error);
    }
};

export { getUserProfile };
