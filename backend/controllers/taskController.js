import { db } from "../config/db.js";
import { newId, newestFirst, taskResponse } from "../utils/records.js";
import { createAndEmitNotification } from "../services/notificationService.js";
import { autoConfirmStaleTasks } from "../services/taskLifecycle.js";
import { paginationMeta } from "../utils/pagination.js";

const participantName = { select: { id: true, name: true } };
const browseParticipants = {
    createdBy: { select: { id: true, name: true, ratingSum: true, ratingCount: true } },
    assignedTo: participantName
};

const attachReviewState = async (tasks, userId) => {
    if (!tasks.length) return [];
    const reviews = await db.review.findMany({
        where: { taskId: { in: tasks.map(({ id }) => id) }, reviewerId: userId },
        select: { taskId: true }
    });
    const reviewed = new Set(reviews.map(({ taskId }) => taskId));
    return tasks.map((task) => ({ ...taskResponse(task), reviewedByMe: reviewed.has(task.id) }));
};

const createTask = async (req, res , next) => {
    try {
        const {
            title,
            description,
            reward,
            pickupLocation,
            dropLocation,
            deadline
        } = req.body;

        const newTask = await db.task.create({ data: {
            id: newId(),
            title,
            description,
            reward,
            pickupLocation,
            dropLocation,
            deadline,
            createdById: req.user.userId
        } });

        res.status(201).json({
            message: "Task created successfully",
            task: taskResponse(newTask)
        });

    } catch (error) {
        next(error);
    }
};

const updateTask = async (req, res, next) => {
    try {
        const taskId = req.params.id;
        const userId = req.user.userId;

        const changes = {};
        for (const field of ["title", "description", "reward"]) {
            if (req.body[field] !== undefined) {
                changes[field] = req.body[field];
            }
        }

        const [updatedTask] = await db.task.updateManyAndReturn({
            where: {
                id: taskId,
                createdById: userId,
                status: "open"
            },
            data: changes
        });

        if (updatedTask) {
            return res.status(200).json({
                message: "Task updated successfully",
                task: taskResponse(updatedTask)
            });
        }

        const task = await db.task.findUnique({ where: { id: taskId }, select: { createdById: true, status: true } });

        if (!task) {
            return res.status(404).json({
                message: "Task not found"
            });
        }

        if (task.createdById !== userId) {
            return res.status(403).json({
                message: "You are not authorized to edit this task"
            });
        }

        return res.status(400).json({
            message: "Only open tasks can be edited"
        });
    } catch (error) {
        next(error);
    }
};

const getTasks = async (req, res, next) => {
    try {
        await autoConfirmStaleTasks({ io: req.app.get("io") });

        const { page, limit, minReward, maxReward, status, search } = req.query;

        const skip = (page - 1) * limit;

        const filters = [{ status }];
        if (status === "open") {
            filters.push({ OR: [{ deadline: null }, { deadline: { gt: new Date() } }] });
        }
        if (search) {
            const literal = search.replace(/[\\%_]/g, "\\$&");
            filters.push({ OR: ["title", "description", "pickupLocation", "dropLocation"]
                .map((field) => ({ [field]: { contains: literal, mode: "insensitive" } })) });
        }
        if (minReward !== undefined || maxReward !== undefined) {
            filters.push({ reward: { gte: minReward, lte: maxReward } });
        }
        const where = { AND: filters };
        const [tasks, totalTasks] = await Promise.all([
            db.task.findMany({ where, orderBy: newestFirst, skip, take: limit, include: browseParticipants }),
            db.task.count({ where })
        ]);

        res.status(200).json({
            message: "Tasks fetched successfully",
            tasks: tasks.map(taskResponse),
            pagination: paginationMeta({
                page,
                limit,
                total: totalTasks,
                totalKey: "totalTasks"
            })
        });
    } catch (error) {
        next(error);
    }
};

const getTaskById = async (req, res , next) => {
    try {
        await autoConfirmStaleTasks({ io: req.app.get("io") });

        const { id } = req.params;

        const task = await db.task.findUnique({ where: { id }, include: { createdBy: participantName, assignedTo: participantName } });

        if (!task) {
            return res.status(404).json({
                message: "Task not found"
            });
        }

        res.status(200).json({
            message: "Task fetched successfully",
            task: taskResponse(task)
        });
    } catch (error) {
        next(error);
    }
};

const acceptTask = async (req, res , next) => {
    try {
        const taskId = req.params.id;
        const userId = req.user.userId;
        // Conditional update so concurrent acceptances cannot both succeed.
        const [updatedTask] = await db.task.updateManyAndReturn({
            where: {
                id: taskId,
                status: "open",
                createdById: { not: userId },
                OR: [{ deadline: null }, { deadline: { gt: new Date() } }]
            },
            data: {
                status: "accepted",
                assignedToId: userId
            }
        });

        if (!updatedTask) {
            return res.status(400).json({
                message: "Task not found, unavailable, or cannot be accepted by the owner"
            });
        }

        const acceptingUser = await db.user.findUnique({ where: { id: userId }, select: { name: true } });
        await createAndEmitNotification({
            recipient: updatedTask.createdById,
            type: "task_accepted",
            message: `${acceptingUser?.name || "A student"} accepted your task.`,
            task: updatedTask.id,
            io: req.app.get("io")
        });

        res.status(200).json({
            message: "Task accepted successfully",
            task: taskResponse(updatedTask)
        });

    } catch (error) {
        next(error);
    }
};

const submitTask = async (req, res, next) => {
    try {
        const taskId = req.params.id;
        const userId = req.user.userId;

        const [updatedTask] = await db.task.updateManyAndReturn({
            where: {
                id: taskId,
                status: "accepted",
                assignedToId: userId
            },
            data: {
                status: "submitted",
                submittedAt: new Date()
            }
        });

        if (!updatedTask) {
            return res.status(400).json({
                message: "Task not found, unavailable, or cannot be submitted by the user"
            });
        }

        const submittingUser = await db.user.findUnique({ where: { id: userId }, select: { name: true } });
        await createAndEmitNotification({
            recipient: updatedTask.createdById,
            type: "task_submitted",
            message: `${submittingUser?.name || "A student"} submitted the task "${updatedTask.title}" for your confirmation.`,
            task: updatedTask.id,
            io: req.app.get("io")
        });

        res.status(200).json({
            message: "Task submitted for confirmation",
            task: taskResponse(updatedTask)
        });
    }
    catch(error){
        next(error);
    }
}

const confirmTask = async (req, res, next) => {
    try {
        const taskId = req.params.id;
        const userId = req.user.userId;

        const [updatedTask] = await db.task.updateManyAndReturn({
            where: {
                id: taskId,
                status: "submitted",
                createdById: userId
            },
            data: {
                status: "completed"
            }
        });

        if (!updatedTask) {
            return res.status(400).json({
                message: "Task not found, unavailable, or cannot be confirmed by the user"
            });
        }

        if (updatedTask.assignedToId) {
            await createAndEmitNotification({
                recipient: updatedTask.assignedToId,
                type: "task_completed",
                message: `The poster confirmed the task "${updatedTask.title}" as completed.`,
                task: updatedTask.id,
                io: req.app.get("io")
            });
        }

        res.status(200).json({
            message: "Task confirmed as completed",
            task: taskResponse(updatedTask)
        });
    }
    catch(error){
        next(error);
    }
}

const cancelTask = async(req,res , next) => {
    try{
        const taskId = req.params.id;
        const userId = req.user.userId;
        const reason = req.body?.reason;

        // Atomic guard: the poster can cancel a task until work is submitted.
        const [cancelledTask] = await db.task.updateManyAndReturn({
            where: {
                id: taskId,
                createdById: userId,
                status: { in: ["open", "accepted"] }
            },
            data: {
                status: "cancelled",
                ...(reason ? { cancelReason: reason } : {})
            }
        });

        if (cancelledTask) {
            if (cancelledTask.assignedToId) {
                await createAndEmitNotification({
                    recipient: cancelledTask.assignedToId,
                    type: "task_cancelled",
                    message: `The poster cancelled the task "${cancelledTask.title}"${reason ? ` — reason: ${reason}` : "."}`,
                    task: cancelledTask.id,
                    io: req.app.get("io")
                });
            }

            return res.status(200).json({
                message: "Task cancelled successfully",
                task: taskResponse(cancelledTask)
            });
        }

        const task = await db.task.findUnique({ where: { id: taskId }, select: { createdById: true, status: true } });

        if(!task){
            return res.status(404).json({
                message: "Task not found"
            });
        }

        if(userId !== task.createdById){
            return res.status(403).json({
                message: "You are not authorized to cancel this task"
            });
        }
        if(task.status === "completed"){
            return res.status(400).json({
                message: "Completed tasks cannot be cancelled"
            });
        }
        if(task.status === "cancelled"){
            return res.status(400).json({
                message: "Task is already cancelled"
            });
        }
        if(task.status === "submitted"){
            return res.status(400).json({
                message: "Submitted tasks cannot be cancelled"
            });
        }

        return res.status(400).json({
            message: "Task could not be cancelled"
        });
    }
    catch(error){
        next(error);
    }
}

const getMyPostedTasks = async (req,res , next) => {
    try{
        await autoConfirmStaleTasks({ io: req.app.get("io") });

        const userId = req.user.userId;
        const { page, limit } = req.query;
        const where = { createdById: userId };

        const [tasks, totalTasks] = await Promise.all([
            db.task.findMany({ where, orderBy: newestFirst, skip: (page - 1) * limit, take: limit, include: browseParticipants }),
            db.task.count({ where })
        ]);

        const tasksWithReviewState = await attachReviewState(tasks, userId);

        res.status(200).json({
            message: "My posted tasks fetched successfully",
            tasks: tasksWithReviewState,
            pagination: paginationMeta({
                page,
                limit,
                total: totalTasks,
                totalKey: "totalTasks"
            })
        });
    }
    catch(error){
        next(error);
    }
}

const getMyAcceptedTasks = async (req,res , next) => {
    try{
        await autoConfirmStaleTasks({ io: req.app.get("io") });

        const userId = req.user.userId;
        const { page, limit } = req.query;
        const where = { assignedToId: userId };

        const [tasks, totalTasks] = await Promise.all([
            db.task.findMany({ where, orderBy: newestFirst, skip: (page - 1) * limit, take: limit, include: { createdBy: { select: { ...browseParticipants.createdBy.select, email: true } } } }),
            db.task.count({ where })
        ]);

        const tasksWithReviewState = await attachReviewState(tasks, userId);

        res.status(200).json({
            message: "My accepted tasks fetched successfully",
            tasks: tasksWithReviewState,
            pagination: paginationMeta({
                page,
                limit,
                total: totalTasks,
                totalKey: "totalTasks"
            })
        });
    }
    catch(error){
        next(error);
    }
}

export {
    createTask,
    updateTask,
    getTasks,
    getTaskById,
    acceptTask,
    submitTask,
    confirmTask,
    cancelTask,
    getMyPostedTasks,
    getMyAcceptedTasks
};
