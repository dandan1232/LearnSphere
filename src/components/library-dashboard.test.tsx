import { render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { LibraryDashboard } from "@/components/library-dashboard";
import type { Attempt, Question, Quiz, SourceDocument } from "@/lib/domain/models";

const mocks = vi.hoisted(() => ({ listSources: vi.fn(), listAttempts: vi.fn(), listReviewEntries: vi.fn() }));

vi.mock("@/lib/storage/database", () => ({ listSources: mocks.listSources, listAttempts: mocks.listAttempts }));
vi.mock("@/lib/review", () => ({ listReviewEntries: mocks.listReviewEntries }));

const source: SourceDocument = {
  schemaVersion: 1,
  id: "network-guide",
  url: "https://example.com/guide",
  title: "网络入门",
  language: "zh-CN",
  adapter: "documentation",
  chapters: [
    { id: "chapter-1", title: "连接建立", url: "https://example.com/guide/one", depth: 0, selected: true },
    { id: "chapter-2", title: "连接释放", url: "https://example.com/guide/two", depth: 0, selected: true },
  ],
  sections: [
    { id: "section-1", chapterId: "chapter-1", title: "建立连接", locator: "第一章", text: "第一章原文" },
    { id: "section-2", chapterId: "chapter-2", title: "释放连接", locator: "第二章", text: "第二章原文" },
  ],
  contentHash: "network-guide-hash",
  importedAt: "2026-08-10T01:00:00.000Z",
};

const question: Question = {
  id: "question-1",
  type: "single",
  prompt: "怎样建立连接？",
  options: [{ id: "a", text: "正确" }, { id: "b", text: "错误" }],
  correctOptionIds: ["a"],
  referenceAnswer: "",
  rubric: [],
  explanation: "建立连接方式的解释",
  points: 100,
  difficulty: "easy",
  knowledgeTags: ["连接"],
  source: { sectionId: "section-1", locator: "第一章", excerpt: "第一章原文" },
};

const quiz: Quiz = {
  schemaVersion: 1,
  id: "network-quiz",
  title: "网络练习",
  sourceIds: [source.id],
  selectedChapterIds: source.chapters.map((chapter) => chapter.id),
  config: { preset: "custom", counts: { single: 1, multiple: 0, boolean: 0, short: 0 }, difficulty: "mixed", outputLanguage: "zh-CN" },
  questions: [question],
  createdAt: "2026-08-10T01:00:00.000Z",
};

const attempt: Attempt = {
  schemaVersion: 1,
  id: "network-attempt",
  quizId: quiz.id,
  quizSnapshot: quiz,
  status: "completed",
  answers: { [question.id]: { selectedOptionIds: ["b"], text: "" } },
  results: {
    [question.id]: {
      questionId: question.id,
      awardedPoints: 0,
      maxPoints: 100,
      correct: false,
      reasoning: "未答对",
      criteria: [],
      gradingStatus: "complete",
    },
  },
  assistance: [],
  score: 0,
  startedAt: "2026-08-10T01:00:00.000Z",
  updatedAt: "2026-08-10T01:10:00.000Z",
  completedAt: "2026-08-10T01:10:00.000Z",
};

it("matches completed questions and due reviews to the chapter that supplied their text", async () => {
  mocks.listSources.mockResolvedValue([source]);
  mocks.listAttempts.mockResolvedValue([attempt]);
  mocks.listReviewEntries.mockReturnValue([{ question, quiz, dueAt: new Date().toISOString() }]);
  render(<LibraryDashboard />);

  expect(await screen.findByRole("link", { name: "继续出题" })).toHaveAttribute("href", "/learn/network-guide/configure");
  expect(screen.getByText("2 个章节 · 1 个练过")).toBeInTheDocument();

  const firstChapter = screen.getByText("连接建立").closest("li")!;
  const secondChapter = screen.getByText("连接释放").closest("li")!;
  expect(firstChapter).toHaveTextContent("练过 · 1 题待复习");
  expect(secondChapter).toHaveTextContent("未练");
  expect(within(secondChapter).getByRole("link", { name: "为连接释放出题" })).toHaveAttribute(
    "href", "/learn/network-guide/configure?chapter=chapter-2",
  );
});
