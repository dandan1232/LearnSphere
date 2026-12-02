import { z } from "zod";

import { attemptSchema, quizSchema, sourceDocumentSchema, tutorThreadSchema, type Attempt } from "@/lib/domain/models";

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

export interface BackupAttemptConflict {
  local: Attempt;
  incoming: Attempt;
}

export interface LearningBackupPreview {
  backup: LearningBackup;
  additions: LearningRecordCounts;
  attemptConflicts: BackupAttemptConflict[];
}

export class BackupPreviewChangedError extends Error {
  constructor() {
    super("本机练习在预览后有更新，请重新查看预览再选择。");
  }
}

function uniqueRecords<Entry extends { id: string }>(records: Entry[]) {
  const byId = new Map<string, Entry>();
  for (const record of records) {
    if (!byId.has(record.id)) byId.set(record.id, record);
  }
  return [...byId.values()];
}

export function parseLearningBackup(value: unknown): LearningBackup {
  const parsed = learningBackupSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error("备份内容无法识别，请选用受支持的 LearnSphere 备份文件。");
  }

  return {
    ...parsed.data,
    sources: uniqueRecords(parsed.data.sources),
    quizzes: uniqueRecords(parsed.data.quizzes),
    attempts: uniqueRecords(parsed.data.attempts),
    tutorThreads: uniqueRecords(parsed.data.tutorThreads),
  };
}

function canonicalAttempt(attempt: Attempt) {
  return JSON.stringify(attempt, (_key, value: unknown) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
  });
}

export function attemptsMatch(left: Attempt, right: Attempt) {
  return canonicalAttempt(left) === canonicalAttempt(right);
}
