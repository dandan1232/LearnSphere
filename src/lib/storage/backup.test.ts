import "fake-indexeddb/auto";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LearningBackup as LearningBackupPanel } from "@/components/learning-backup";
import { BackupPreviewChangedError, type LearningBackup } from "@/lib/storage/backup";
import {
  confirmLearningBackup,
  exportLearningBackup,
  getAttempt,
  getSource,
  previewLearningBackup,
  putAttempt,
  putSource,
  resetDatabaseConnectionForTests,
  restoreLearningBackup,
} from "@/lib/storage/database";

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
const completedAttempt = {
  ...attempt,
  status: "completed",
  score: 100,
  completedAt: timestamp,
} satisfies LearningBackup["attempts"][number];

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

  it("previews new records and real conflicts without writing, then keeps local attempts by default", async () => {
    const identical = { ...attempt, id: "identical", answers: { question: { text: "", selectedOptionIds: ["yes"] } } };
    await putAttempt(attempt);
    await putAttempt(identical);
    const added = { ...attempt, id: "new" };
    const preview = await previewLearningBackup({
      ...backup,
      sources: [source, source],
      attempts: [completedAttempt, attempt, { ...attempt, id: identical.id }, added],
    });

    expect(preview.additions).toEqual({ sources: 1, quizzes: 1, attempts: 1, tutorThreads: 1 });
    expect(preview.attemptConflicts).toEqual([{ local: attempt, incoming: completedAttempt }]);
    await expect(getSource(source.id)).resolves.toBeUndefined();
    await expect(getAttempt(added.id)).resolves.toBeUndefined();
    await expect(confirmLearningBackup(preview, new Set())).resolves.toMatchObject({ additions: preview.additions, replacedAttempts: 0 });
    await expect(getAttempt(attempt.id)).resolves.toEqual(attempt);
    await expect(getAttempt(added.id)).resolves.toEqual(added);
  });

  it("adds new records and replaces only the attempts explicitly selected", async () => {
    const otherAttempt = { ...attempt, id: "other" };
    await putAttempt(attempt);
    await putAttempt(otherAttempt);
    const preview = await previewLearningBackup({
      ...backup,
      attempts: [completedAttempt, { ...completedAttempt, id: otherAttempt.id }],
    });

    await expect(confirmLearningBackup(preview, new Set([attempt.id]))).resolves.toEqual({
      additions: { sources: 1, quizzes: 1, attempts: 0, tutorThreads: 1 }, replacedAttempts: 1,
    });
    await expect(getAttempt(attempt.id)).resolves.toEqual(completedAttempt);
    await expect(getAttempt(otherAttempt.id)).resolves.toEqual(otherAttempt);
  });

  it("aborts the whole restore when a selected local attempt changes during preview even with the same timestamp", async () => {
    await putAttempt(attempt);
    const preview = await previewLearningBackup({ ...backup, attempts: [completedAttempt] });
    const updatedAttempt = { ...attempt, answers: { question: { selectedOptionIds: ["no"], text: "" } } };
    await putAttempt(updatedAttempt);

    await expect(confirmLearningBackup(preview, new Set([attempt.id]))).rejects.toBeInstanceOf(BackupPreviewChangedError);
    await expect(getAttempt(attempt.id)).resolves.toEqual(updatedAttempt);
    await expect(exportLearningBackup()).resolves.toMatchObject({ sources: [], quizzes: [], tutorThreads: [] });
  });

  it("keeps the local attempt if another store fails after a selected replacement was queued", async () => {
    await putAttempt(attempt);
    const preview = await previewLearningBackup({ ...backup, attempts: [completedAttempt] });
    const add = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(function (this: IDBObjectStore, value, key) {
      if (this.name === "tutorThreads") throw new Error("模拟写入失败");
      return add.call(this, value, key);
    });

    await expect(confirmLearningBackup(preview, new Set([attempt.id]))).rejects.toThrow("模拟写入失败");
    await expect(getAttempt(attempt.id)).resolves.toEqual(attempt);
    await expect(exportLearningBackup()).resolves.toMatchObject({ sources: [], quizzes: [], tutorThreads: [] });
  });

  it("shows both versions before the user can select a backup version and confirm", async () => {
    await putAttempt(attempt);
    const file = new File([JSON.stringify({ ...backup, attempts: [completedAttempt] })], "learnsphere.json", { type: "application/json" });
    render(createElement(LearningBackupPanel));
    fireEvent.change(screen.getByLabelText("选择备份文件"), { target: { files: [file] } });

    expect(await screen.findByRole("heading", { name: "恢复预览" })).toBeVisible();
    expect(screen.getByRole("radio", { name: /保留本机/ })).toBeChecked();
    expect(screen.getByText("未完成 · 已答 1/1 题")).toBeVisible();
    expect(screen.getByText("已完成 · 100 分")).toBeVisible();
    await expect(getAttempt(attempt.id)).resolves.toEqual(attempt);

    fireEvent.click(screen.getByRole("radio", { name: /使用备份版本/ }));
    fireEvent.click(screen.getByRole("button", { name: "确认恢复" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("已使用备份版本恢复 1 场练习"));
    await expect(getAttempt(attempt.id)).resolves.toEqual(completedAttempt);

    fireEvent.change(screen.getByLabelText("选择备份文件"), { target: { files: [file] } });
    expect(await screen.findByText("这份备份中的学习记录已存在。")).toBeVisible();
    expect(screen.getByRole("button", { name: "确认恢复" })).toBeDisabled();
  });
});
