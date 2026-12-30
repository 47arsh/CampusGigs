import { db } from "../config/db.js";
import { newId, notificationResponse } from "../utils/records.js";
import { logger } from "../utils/logger.js";

const createAndEmitNotification = async ({
    recipient,
    type,
    message,
    task,
    io
}) => {
    if (!recipient || !type || !message) {
        return null;
    }

    let notification;

    try {
        notification = await db.notification.create({ data: { id: newId(), recipientId: recipient, type, message, taskId: task } });
    } catch (error) {
        // Notification failures must not fail an already-committed task mutation.
        logger.error("Failed to create notification", {
            name: error.name,
            message: error.message
        });
        return null;
    }

    if (io) {
        try {
            io.to(`user:${recipient.toString()}`).emit("notification:new", {
                ...notificationResponse(notification),
                createdAt: notification.createdAt.toISOString ? notification.createdAt.toISOString() : notification.createdAt
            });
        } catch (error) {
            logger.error("Failed to emit notification", {
                name: error.name,
                message: error.message
            });
        }
    }

    return notification;
};

export { createAndEmitNotification };
