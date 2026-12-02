import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { VariantPracticeButton } from "@/components/variant-practice-button";
import type { Question, Quiz, SourceDocument } from "@/lib/domain/models";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  getSource: vi.fn(),
  putQuiz: vi.fn(),
  fetch: vi.fn(),
  loadApiKey: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/storage/database", () => ({ getSource: mocks.getSource, putQuiz: mocks.putQuiz }));
vi.mock("@/lib/storage/settings", () => ({
  loadAppSettings: () => ({ provider: { baseUrl: "https://api.example.com/v1", model: "study-model" } }),
  loadApiKey: mocks.loadApiKey,
}));

const question: Question = {
  id: "old-question",
  type: "boolean",
  prompt: "先观察再行动，对吗？",
  options: [{ id: "A", text: "对" }, { id: "B", text: "错" }],
  correctOptionIds: ["A"],
  referenceAnswer: "",
  rubric: [],
  explanation: "观察先于行动。",
  points: 100,
  difficulty: "easy",
  knowledgeTags: ["观察"],
  source: { sectionId: "section-1", locator: "第一章 / 观察", excerpt: "应先观察再行动。" },
};

const source: SourceDocument = {
  schemaVersion: 1,
  id: "source-original",
  url: "https://example.com/guide",
  title: "测试文档",
  language: "zh-CN",
  adapter: "documentation",
  chapters: [{ id: "chapter-1", title: "第一章", url: "https://example.com/guide", depth: 0, selected: true }],
  sections: [
    { id: "section-1", chapterId: "chapter-1", title: "观察", locator: question.source.locator, text: "应先观察再行动。" },
    { id: "section-2", chapterId: "chapter-1", title: "记忆", locator: "第一章 / 记忆", text: "不相关的原文内容。" },
  ],
  contentHash: "hash-original",
  importedAt: "2026-08-10T01:00:00.000Z",
};

const quiz: Quiz = {
  schemaVersion: 1,
  id: "old-quiz",
  title: "今日复习",
  sourceIds: ["source-updated", source.id],
  selectedChapterIds: ["chapter-1"],
  config: {
    preset: "custom",
    counts: { single: 0, multiple: 0, boolean: 1, short: 0 },
    difficulty: "mixed",
    outputLanguage: "zh-CN",
  },
  questions: [question],
  createdAt: "2026-08-10T01:00:00.000Z",
};

describe("VariantPracticeButton", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("fetch", mocks.fetch);
    mocks.loadApiKey.mockReturnValue("test-key");
    mocks.getSource.mockImplementation(async (id: string) => id === source.id ? source : {
      ...source,
      id,
      sections: [{ ...source.sections[0], text: "与原题引用不同的版本。" }],
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("can retry, finds the original source among multiple versions and saves the new quiz", async () => {
    const newQuiz = {
      ...quiz,
      id: "new-quiz",
      sourceIds: [source.id],
      questions: [{ ...question, id: "new-question", prompt: "巡检机器人预先观察房间，对吗？" }],
    };
    mocks.fetch.mockResolvedValueOnce(Response.json({
      error: { code: "PROVIDER_FAILED", message: "模型暂时不可用。" },
    }, { status: 502 })).mockResolvedValueOnce(Response.json({ quiz: newQuiz }));

    render(<VariantPracticeButton attemptId="original-attempt" quiz={quiz} question={question} />);
    fireEvent.click(screen.getByRole("button", { name: "同知识点换题" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("模型暂时不可用。");
    expect(mocks.putQuiz).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "同知识点换题" }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/quiz/new-quiz"));

    const body = JSON.parse(mocks.fetch.mock.calls[1][1].body);
    expect(body.source).toMatchObject({ id: source.id, sections: [source.sections[0]] });
    expect(body.variation).toEqual({ originalPrompt: question.prompt, knowledgeTags: question.knowledgeTags });
    expect(body.config.counts).toEqual(quiz.config.counts);
    expect(mocks.putQuiz).toHaveBeenCalledWith({
      ...newQuiz,
      variation: { originalAttemptId: "original-attempt", originalQuestionId: question.id },
    });
  });

  it("shows a settings link without making a request when the model is not connected", () => {
    mocks.loadApiKey.mockReturnValue("");

    render(<VariantPracticeButton attemptId="original-attempt" quiz={quiz} question={question} />);
    fireEvent.click(screen.getByRole("button", { name: "同知识点换题" }));

    expect(screen.getByRole("link", { name: "打开模型设置" })).toHaveAttribute("href", "/settings");
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
