import { db } from "../config/db.js";
import { newestFirst, notificationResponse } from "../utils/records.js";
import { paginationMeta } from "../utils/pagination.js";

const getNotifications = async (req, res, next) => {
    try {
        const { page, limit } = req.query;
        const where = { recipientId: req.user.userId };

        const [notifications, totalNotifications] = await Promise.all([
            db.notification.findMany({ where, orderBy: newestFirst, skip: (page - 1) * limit, take: limit }),
            db.notification.count({ where })
        ]);

        res.status(200).json({
            message: "Notifications fetched successfully",
            notifications: notifications.map(notificationResponse),
            pagination: paginationMeta({
                page,
                limit,
                total: totalNotifications,
                totalKey: "totalNotifications"
            })
        });
    } catch (error) {
        next(error);
    }
};

const markNotificationAsRead = async (req, res, next) => {
    try {
        const { id } = req.params;

        const [notification] = await db.notification.updateManyAndReturn({
            where: { id, recipientId: req.user.userId }, data: { read: true }
        });

        if (!notification) {
            return res.status(404).json({
                message: "Notification not found"
            });
        }

        res.status(200).json({
            message: "Notification marked as read",
            notification: notificationResponse(notification)
        });
    } catch (error) {
        next(error);
    }
};

export { getNotifications, markNotificationAsRead };
