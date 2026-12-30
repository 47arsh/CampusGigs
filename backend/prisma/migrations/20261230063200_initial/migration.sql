-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('open', 'accepted', 'submitted', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('task_accepted', 'task_submitted', 'task_completed', 'task_cancelled', 'review_received', 'general');

-- CreateTable
CREATE TABLE "User" (
    "id" VARCHAR(24) NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "ratingSum" INTEGER NOT NULL DEFAULT 0,
    "ratingCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Task" (
    "id" VARCHAR(24) NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "reward" DOUBLE PRECISION NOT NULL,
    "pickupLocation" TEXT NOT NULL,
    "dropLocation" TEXT NOT NULL,
    "createdById" VARCHAR(24) NOT NULL,
    "assignedToId" VARCHAR(24),
    "status" "TaskStatus" NOT NULL DEFAULT 'open',
    "submittedAt" TIMESTAMPTZ(3),
    "deadline" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Review" (
    "id" VARCHAR(24) NOT NULL,
    "taskId" VARCHAR(24) NOT NULL,
    "reviewerId" VARCHAR(24) NOT NULL,
    "revieweeId" VARCHAR(24) NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" VARCHAR(24) NOT NULL,
    "recipientId" VARCHAR(24) NOT NULL,
    "type" "NotificationType" NOT NULL DEFAULT 'general',
    "message" TEXT NOT NULL,
    "taskId" VARCHAR(24),
    "read" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiAgentUsage" (
    "id" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AiAgentUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Task_status_createdAt_idx" ON "Task"("status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "Task_status_deadline_idx" ON "Task"("status", "deadline");

-- CreateIndex
CREATE INDEX "Task_createdById_createdAt_idx" ON "Task"("createdById", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "Task_assignedToId_createdAt_idx" ON "Task"("assignedToId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "Review_revieweeId_createdAt_idx" ON "Review"("revieweeId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "Review_taskId_reviewerId_key" ON "Review"("taskId", "reviewerId");

-- CreateIndex
CREATE INDEX "Notification_recipientId_idx" ON "Notification"("recipientId");

-- CreateIndex
CREATE INDEX "Notification_read_idx" ON "Notification"("read");

-- CreateIndex
CREATE INDEX "Notification_createdAt_idx" ON "Notification"("createdAt");

-- CreateIndex
CREATE INDEX "Notification_recipientId_read_createdAt_idx" ON "Notification"("recipientId", "read", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "AiAgentUsage_expiresAt_idx" ON "AiAgentUsage"("expiresAt");

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_revieweeId_fkey" FOREIGN KEY ("revieweeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Enforce invariants independently of the application and the import path.
ALTER TABLE "User" ADD CONSTRAINT "User_hex_id" CHECK ("id" ~ '^[0-9a-f]{24}$');
ALTER TABLE "User" ADD CONSTRAINT "User_normalized_email" CHECK ("email" = lower("email"));
ALTER TABLE "User" ADD CONSTRAINT "User_nonnegative_ratings" CHECK ("ratingSum" >= 0 AND "ratingCount" >= 0);
ALTER TABLE "Task" ADD CONSTRAINT "Task_hex_id" CHECK ("id" ~ '^[0-9a-f]{24}$');
ALTER TABLE "Task" ADD CONSTRAINT "Task_valid_reward" CHECK ("reward" >= 10 AND "reward" < 'Infinity'::double precision);
ALTER TABLE "Review" ADD CONSTRAINT "Review_hex_id" CHECK ("id" ~ '^[0-9a-f]{24}$');
ALTER TABLE "Review" ADD CONSTRAINT "Review_valid_rating" CHECK ("rating" BETWEEN 1 AND 5);
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_hex_id" CHECK ("id" ~ '^[0-9a-f]{24}$');
ALTER TABLE "AiAgentUsage" ADD CONSTRAINT "AiAgentUsage_positive_count" CHECK ("count" > 0);
