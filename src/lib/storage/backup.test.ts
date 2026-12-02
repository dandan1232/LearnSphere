import "fake-indexeddb/auto";

import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LearningBackup } from "@/lib/storage/backup";
import { exportLearningBackup, putSource, resetDatabaseConnectionForTests, restoreLearningBackup } from "@/lib/storage/database";

const timestamp = "2026-11-28T02:00:00.000Z";
const chapter = { id: "chapter", title: "缓存", url: "https://example.com/cache", depth: 0, selected: true };
const section = { id: "section", chapterId: chapter.id, title: "缓存", locator: "缓存", text: "缓存复用已取得的响应。" };
const source = {
  schemaVersion: 1,
  id: "source",
  url: chapter.url,
  title: "HTTP 文档",
  language: "zh-CN",
  adapter: "article",
  chapters: [chapter],
  sections: [section],
  contentHash: "content-hash",
  importedAt: timestamp,
} satisfies LearningBackup["sources"][number];
const quiz = {
  schemaVersion: 1,
  id: "quiz",
  title: "缓存练习",
  sourceIds: [source.id],
  selectedChapterIds: [chapter.id],
  config: { preset: "quick", counts: { single: 0, multiple: 0, boolean: 1, short: 0 }, difficulty: "easy", outputLanguage: "zh-CN" },
  questions: [{
    id: "question",
    type: "boolean",
    prompt: "缓存可以复用已有的响应吗？",
    options: [{ id: "yes", text: "是" }, { id: "no", text: "否" }],
    correctOptionIds: ["yes"],
    referenceAnswer: "",
    rubric: [],
    explanation: section.text,
    points: 100,
    difficulty: "easy",
    knowledgeTags: ["缓存"],
    source: { sectionId: section.id, locator: section.locator, excerpt: section.text },
  }],
  createdAt: timestamp,
} satisfies LearningBackup["quizzes"][number];
const attempt = {
  schemaVersion: 1,
  id: "attempt",
  quizId: quiz.id,
  quizSnapshot: quiz,
  status: "active",
  answers: { question: { selectedOptionIds: ["yes"], text: "" } },
  results: {},
  assistance: [],
  score: null,
  startedAt: timestamp,
  updatedAt: timestamp,
  completedAt: null,
} satisfies LearningBackup["attempts"][number];
const tutorThread = {
  schemaVersion: 1,
  id: "thread",
  attemptId: attempt.id,
  questionId: "question",
  messages: [{ id: "message", role: "user", content: "可以给一个提示吗？", createdAt: timestamp }],
  updatedAt: timestamp,
} satisfies LearningBackup["tutorThreads"][number];
const backup = {
  format: "learnsphere-backup",
  version: 1,
  exportedAt: timestamp,
  sources: [source],
  quizzes: [quiz],
  attempts: [attempt],
  tutorThreads: [tutorThread],
} satisfies LearningBackup;

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  resetDatabaseConnectionForTests();
});

afterEach(() => {
  resetDatabaseConnectionForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("learning backups", () => {
  it("restores all learning stores and strips unknown fields from the exported backup", async () => {
    const input = {
      ...backup,
      apiKey: "top-level-secret",
      sources: [{ ...source, ignoredProperty: "nested-unknown-value" }],
    };

    await expect(restoreLearningBackup(input)).resolves.toEqual({ sources: 1, quizzes: 1, attempts: 1, tutorThreads: 1 });
    await expect(exportLearningBackup()).resolves.toEqual({ ...backup, exportedAt: expect.any(String) });
  });

  it("keeps existing records and merges concurrent restores only once", async () => {
    const existing = { ...source, title: "当前浏览器的资料" };
    await putSource(existing);

    expect(await Promise.all([restoreLearningBackup(backup), restoreLearningBackup(backup)])).toEqual([
      { sources: 0, quizzes: 1, attempts: 1, tutorThreads: 1 },
      { sources: 0, quizzes: 0, attempts: 0, tutorThreads: 0 },
    ]);
    await expect(exportLearningBackup()).resolves.toEqual({ ...backup, exportedAt: expect.any(String), sources: [existing] });
  });

  it("rejects unsupported versions and malformed records before adding any data", async () => {
    await expect(restoreLearningBackup({ ...backup, version: 2 })).rejects.toThrow("备份内容无法识别");
    await expect(restoreLearningBackup({ ...backup, tutorThreads: [{ ...tutorThread, messages: null }] })).rejects.toThrow("备份内容无法识别");
    await expect(exportLearningBackup()).resolves.toMatchObject({ sources: [], quizzes: [], attempts: [], tutorThreads: [] });
  });

  it("rolls back every store when a write fails after restoration starts", async () => {
    const add = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(function (this: IDBObjectStore, value, key) {
      if (this.name === "tutorThreads") throw new Error("模拟写入失败");
      return add.call(this, value, key);
    });

    await expect(restoreLearningBackup(backup)).rejects.toThrow("模拟写入失败");
    await expect(exportLearningBackup()).resolves.toMatchObject({ sources: [], quizzes: [], attempts: [], tutorThreads: [] });
  });
});
