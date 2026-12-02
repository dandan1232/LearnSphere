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

it("combines saved batches for the same PDF and counts overlapping reviews once", async () => {
  const older: SourceDocument = {
    ...source,
    id: "pdf-first-batch",
    url: "urn:learnsphere:file:a1b2c3",
    adapter: "pdf",
  };
  const thirdChapter = { ...source.chapters[1], id: "chapter-3", title: "异常断开" };
  const thirdSection = { ...source.sections[1], id: "section-3", chapterId: thirdChapter.id };
  const newer: SourceDocument = {
    ...older,
    id: "pdf-second-batch",
    chapters: [source.chapters[1], thirdChapter],
    sections: [source.sections[1], thirdSection],
    importedAt: "2026-08-11T01:00:00.000Z",
  };
  const separate: SourceDocument = { ...older, id: "different-pdf", url: "urn:learnsphere:file:d4e5f6" };
  const overlappingQuestion: Question = {
    ...question, id: "question-2", source: { ...question.source, sectionId: source.sections[1].id },
  };
  const thirdQuestion: Question = {
    ...question, id: "question-3", source: { ...question.source, sectionId: thirdSection.id },
  };
  function completedBatch(record: SourceDocument, questions: Question[]): Attempt {
    return {
      ...attempt,
      id: record.id,
      quizSnapshot: { ...quiz, sourceIds: [record.id], questions },
      results: Object.fromEntries(questions.map(({ id }) => [id, { ...attempt.results[question.id], questionId: id }])),
    };
  }

  mocks.listSources.mockResolvedValue([newer, older, separate]);
  mocks.listAttempts.mockResolvedValue([
    completedBatch(older, [question, overlappingQuestion]),
    completedBatch(newer, [thirdQuestion]),
  ]);
  mocks.listReviewEntries.mockReturnValue([{
    question: overlappingQuestion,
    quiz: { ...quiz, sourceIds: [older.id, newer.id] },
    dueAt: "2000-01-01T00:00:00.000Z",
  }]);
  render(<LibraryDashboard />);

  const sameFile = (await screen.findByText("3 个章节 · 3 个练过")).closest("details")!.parentElement!;
  const otherFile = screen.getByText("2 个章节 · 0 个练过").closest("details")!.parentElement!;
  expect(within(sameFile).getByText("1 题待复习", { selector: "summary span" })).toBeInTheDocument();
  expect(within(sameFile).getAllByRole("link", { name: "为连接释放出题" })).toHaveLength(1);
  expect(within(sameFile).queryByRole("link", { name: "继续出题" })).not.toBeInTheDocument();
  expect(within(otherFile).getByRole("link", { name: "继续出题" })).toHaveAttribute(
    "href", "/learn/different-pdf/configure",
  );
  expect(within(sameFile).getByRole("link", { name: "为连接建立出题" })).toHaveAttribute(
    "href", "/learn/pdf-first-batch/configure?chapter=chapter-1",
  );
  expect(within(sameFile).getByRole("link", { name: "为连接释放出题" })).toHaveAttribute(
    "href", "/learn/pdf-second-batch/configure?chapter=chapter-2",
  );
  expect(within(sameFile).getByRole("link", { name: "为异常断开出题" })).toHaveAttribute(
    "href", "/learn/pdf-second-batch/configure?chapter=chapter-3",
  );
});
