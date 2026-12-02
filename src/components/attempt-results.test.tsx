import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AttemptResults } from "@/components/attempt-results";
import type { Attempt, Quiz } from "@/lib/domain/models";

const mocks = vi.hoisted(() => ({ getAttempt: vi.fn(), listAttempts: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/storage/database", () => ({ getAttempt: mocks.getAttempt, listAttempts: mocks.listAttempts }));
vi.mock("@/components/tutor-panel", () => ({ TutorPanel: () => null }));
vi.mock("@/components/variant-practice-button", () => ({ VariantPracticeButton: () => null }));

function completedAttempt(id: string, completedAt: string, score: number): Attempt {
  const questionId = `question-${id}`;
  return {
    schemaVersion: 1,
    id,
    quizId: `quiz-${id}`,
    quizSnapshot: {
      schemaVersion: 1,
      id: `quiz-${id}`,
      title: `测验 ${id}`,
      sourceIds: ["source-1"],
      selectedChapterIds: ["chapter-1"],
      config: {
        preset: "custom",
        counts: { single: 0, multiple: 1, boolean: 0, short: 0 },
        difficulty: "mixed",
        outputLanguage: "zh-CN",
      },
      questions: [{
        id: questionId,
        type: "multiple",
        prompt: `题目 ${id}`,
        options: [{ id: "A", text: "答案 A" }, { id: "B", text: "答案 B" }, { id: "C", text: "干扰项" }],
        correctOptionIds: ["A", "B"],
        referenceAnswer: "",
        rubric: [],
        explanation: "选择两个答案。",
        points: 100,
        difficulty: "easy",
        knowledgeTags: ["同知识点"],
        source: { sectionId: "section-1", locator: "第一节", excerpt: "原文证据" },
      }],
      createdAt: "2026-12-02T00:00:00.000Z",
    },
    status: "completed",
    answers: {},
    results: {
      [questionId]: {
        questionId,
        awardedPoints: score,
        maxPoints: 100,
        correct: score === 100 ? true : score === 0 ? false : null,
        reasoning: "",
        criteria: [],
        gradingStatus: "complete",
      },
    },
    assistance: [],
    score,
    startedAt: "2026-12-02T00:00:00.000Z",
    updatedAt: completedAt,
    completedAt,
  };
}

const original = completedAttempt("original", "2026-12-02T01:00:00.000Z", 0);
const origin: Quiz["variation"] = {
  originalAttemptId: original.id,
  originalQuestionId: original.quizSnapshot.questions[0].id,
};

function completedVariation(id: string, completedAt: string, score: number, variation = origin) {
  const attempt = completedAttempt(id, completedAt, score);
  attempt.quizSnapshot.variation = variation;
  return attempt;
}

describe("AttemptResults variation links", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.listAttempts.mockResolvedValue([]);
  });

  it("shows the most recently completed direct variation for the original question", async () => {
    const older = completedVariation("older", "2026-12-02T02:00:00.000Z", 100);
    older.updatedAt = "2026-12-02T08:00:00.000Z";
    const latest = completedVariation("latest", "2026-12-02T03:00:00.000Z", 50);
    const active = completedVariation("active", "2026-12-02T04:00:00.000Z", 100);
    active.status = "active";
    active.completedAt = null;
    const unrelated = completedVariation("unrelated", "2026-12-02T05:00:00.000Z", 100, {
      ...origin,
      originalAttemptId: "other-attempt",
    });
    const retake = completedVariation("retake", "2026-12-02T06:00:00.000Z", 100);
    retake.quizSnapshot.review = { kind: "missed", originalAttemptId: latest.id };
    mocks.getAttempt.mockResolvedValue(original);
    let finishHistory!: (attempts: Attempt[]) => void;
    mocks.listAttempts.mockReturnValue(new Promise<Attempt[]>((resolve) => { finishHistory = resolve; }));

    render(<AttemptResults attemptId={original.id} />);
    fireEvent.click(await screen.findByText("题目 original"));

    expect(screen.queryByRole("link", { name: "查看新题结果" })).not.toBeInTheDocument();
    finishHistory([older, active, retake, unrelated, latest]);
    expect(await screen.findByRole("heading", { name: "同知识点新题未满分" })).toBeInTheDocument();
    expect(screen.getByText("50 / 100 分")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "查看新题结果" })).toHaveAttribute("href", "/attempt/latest/results#question-question-latest");
  });

  it("links from a variation back to its exact original question while that question exists", async () => {
    const latest = completedVariation("latest", "2026-12-02T03:00:00.000Z", 100);
    mocks.getAttempt.mockImplementation(async (id: string) => id === latest.id ? latest : original);

    render(<AttemptResults attemptId={latest.id} />);

    expect(await screen.findByRole("link", { name: "返回原题" })).toHaveAttribute("href", "/attempt/original/results#question-question-original");
  });

  it("keeps a variation accessible when its original attempt is missing", async () => {
    const latest = completedVariation("latest", "2026-12-02T03:00:00.000Z", 100);
    mocks.getAttempt.mockImplementation(async (id: string) => id === latest.id ? latest : undefined);

    render(<AttemptResults attemptId={latest.id} />);

    expect(await screen.findByRole("heading", { name: "测验 latest" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "返回原题" })).not.toBeInTheDocument();
  });
});
