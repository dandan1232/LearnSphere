import { z } from "zod";

import { attemptSchema, quizSchema, sourceDocumentSchema, tutorThreadSchema } from "@/lib/domain/models";

export const learningBackupSchema = z.object({
  format: z.literal("learnsphere-backup"),
  version: z.literal(1),
  exportedAt: z.iso.datetime(),
  sources: z.array(sourceDocumentSchema),
  quizzes: z.array(quizSchema),
  attempts: z.array(attemptSchema),
  tutorThreads: z.array(tutorThreadSchema),
});

export type LearningBackup = z.infer<typeof learningBackupSchema>;

export type LearningRecordCounts = Record<"sources" | "quizzes" | "attempts" | "tutorThreads", number>;
