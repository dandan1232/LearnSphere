import { describe, expect, it } from "vitest";

import type { Attempt, Question, Quiz } from "@/lib/domain/models";
import { createMissedReviewQuiz, listReviewEntries, planDailyReview } from "@/lib/review";

const question: Question = {
  id: "question-1",
  type: "single",
  prompt: "请求如何被缓存？",
  options: [{ id: "a", text: "通过缓存控制" }, { id: "b", text: "通过样式" }],
  correctOptionIds: ["a"],
  referenceAnswer: "",
  rubric: [],
  explanation: "缓存控制决定缓存行为。",
  points: 10,
  difficulty: "easy",
  knowledgeTags: ["缓存"],
  source: { sectionId: "section-1", locator: "第 1 章", excerpt: "缓存控制" },
};

function localDate(day: number, hour = 0) {
  return new Date(2026, 11, day, hour);
}

function completed(day: number, questions: Question[], scores: number[], sourceId = "source-1"): Attempt {
  const completedAt = localDate(day, 17).toISOString();
  const quiz: Quiz = {
    schemaVersion: 1,
    id: `quiz-${sourceId}`,
    title: "缓存练习",
    sourceIds: [sourceId],
    selectedChapterIds: [`chapter-${sourceId}`],
    config: {
      preset: "custom",
      counts: { single: questions.length, multiple: 0, boolean: 0, short: 0 },
      difficulty: "mixed",
      outputLanguage: "zh-CN",
    },
    questions,
    createdAt: completedAt,
  };
  return {
    schemaVersion: 1,
    id: `attempt-${day}-${sourceId}`,
    quizId: quiz.id,
    quizSnapshot: quiz,
    status: "completed",
    answers: {},
    results: Object.fromEntries(questions.map((item, index) => [item.id, {
      questionId: item.id,
      awardedPoints: scores[index],
      maxPoints: item.points,
      correct: scores[index] === item.points,
      reasoning: "",
      criteria: [],
      gradingStatus: "complete",
    }])),
    assistance: [],
    score: 50,
    startedAt: completedAt,
    updatedAt: completedAt,
    completedAt,
  };
}

describe("review planning", () => {
  it("reuses only graded questions that received less than full credit", () => {
    const full = { ...question, id: "full" };
    const pending = { ...question, id: "pending" };
    const attempt = completed(1, [full, question, pending], [10, 5, 0]);
    attempt.results.pending.gradingStatus = "pending";

    expect(createMissedReviewQuiz(attempt)).toMatchObject({
      config: { counts: { single: 1 } },
      questions: [question],
      review: { kind: "missed", originalAttemptId: attempt.id },
    });
  });

  it("uses completion time and moves a missed question through local calendar days", () => {
    const missed = completed(1, [question], [5]);
    missed.updatedAt = localDate(15).toISOString();
    const answered = completed(2, [question], [10]);
    const answeredAgain = completed(5, [question], [10]);
    const missedAgain = completed(12, [question], [0]);

    expect(listReviewEntries([missed])[0].dueAt).toBe(localDate(2).toISOString());
    expect(listReviewEntries([answered, missed])[0]).toMatchObject({ streak: 1, dueAt: localDate(5).toISOString() });
    expect(listReviewEntries([answeredAgain, answered, missed])[0]).toMatchObject({ streak: 2, dueAt: localDate(12).toISOString() });
    expect(listReviewEntries([missedAgain, answeredAgain, missed, answered])[0])
      .toMatchObject({ streak: 0, dueAt: localDate(13).toISOString() });
    expect(listReviewEntries([answered])).toEqual([]);
  });

  it("keeps the next review date when a learner answers correctly before it is due", () => {
    const missed = completed(1, [question], [0]);
    const sameDay = {
      ...completed(1, [question], [10]),
      id: "attempt-same-day",
      completedAt: localDate(1, 18).toISOString(),
    };
    const onDueDate = completed(2, [question], [10]);
    const repeatedEarly = completed(3, [question], [10]);

    expect(listReviewEntries([sameDay, missed])[0]).toMatchObject({ streak: 0, dueAt: localDate(2).toISOString() });
    expect(listReviewEntries([repeatedEarly, onDueDate, sameDay, missed])[0])
      .toMatchObject({ streak: 1, dueAt: localDate(5).toISOString() });
  });

  it("advances only questions answered without a guided hint", () => {
    const other = { ...question, id: "question-2" };
    const missed = completed(1, [question, other], [0, 0]);
    const review = completed(2, [question, other], [10, 10]);
    review.assistance = [
      { questionId: question.id, mode: "guided", usedAt: localDate(2, 16).toISOString() },
      { questionId: other.id, mode: "review", usedAt: localDate(2, 18).toISOString() },
    ];

    const entries = listReviewEntries([review, missed]);
    expect(entries.map(({ question, streak, dueAt }) => [question.id, streak, dueAt])).toEqual([
      [question.id, 0, localDate(2).toISOString()],
      [other.id, 1, localDate(5).toISOString()],
    ]);
  });

  it("gives the sixth due question a separate optional attempt and keeps the first result", () => {
    const questions = Array.from({ length: 6 }, (_, i) => ({ ...question, id: `q-${i}` }));
    const missed = completed(1, questions, questions.map(() => 0));
    const firstQuiz = planDailyReview([missed], localDate(2)).quiz!;
    const first = {
      ...completed(2, firstQuiz.questions, [10, 10, 10, 10, 10]),
      quizId: firstQuiz.id,
      quizSnapshot: firstQuiz,
    };
    const now = localDate(2, 19);
    const plan = planDailyReview([first, missed], now);
    expect(plan.current).toBe(first);
    expect(plan.dueCount).toBe(1);
    expect(plan.quiz?.questions).toEqual([questions[5]]);
    expect(plan.quiz?.id).not.toBe(firstQuiz.id);
    expect(planDailyReview([missed, first], now).quiz?.id).toBe(plan.quiz?.id);

    const extra = {
      ...completed(2, [questions[5]], [10], "extra"),
      completedAt: localDate(2, 18).toISOString(),
      quizId: plan.quiz!.id,
      quizSnapshot: plan.quiz!,
    };
    const resumable = planDailyReview([{ ...extra, status: "active", completedAt: null }, first, missed], now);
    expect(resumable.current?.id).toBe(extra.id);
    expect(resumable.quiz).toBeUndefined();
    const done = planDailyReview([first, missed, extra], now);
    expect(done.current).toBe(extra);
    expect(done.first).toBe(first);
    expect(done.dueCount).toBe(0);
    expect(done.quiz).toBeUndefined();
    expect(first.quizSnapshot.questions).toHaveLength(5);
  });

  it("selects at most five due questions across sources and resumes the same daily review", () => {
    const before = completed(1, [question], [0]);
    const extra = Array.from({ length: 5 }, (_, index) => ({ ...question, id: `extra-${index}` }));
    const other = completed(2, extra, [0, 0, 0, 0, 0], "source-2");
    const history = [other, before];

    expect(planDailyReview(history, localDate(2)).quiz?.questions).toEqual([question]);
    const plan = planDailyReview(history, localDate(3));
    expect(plan.dueCount).toBe(6);
    expect(plan.quiz).toMatchObject({
      id: "review-daily-2026-12-03",
      sourceIds: ["source-1", "source-2"],
      config: { counts: { single: 5 } },
    });
    expect(plan.quiz?.questions).toHaveLength(5);

    const current = {
      ...completed(3, [question], [10]),
      quizId: plan.quiz!.id,
      quizSnapshot: plan.quiz!,
    };
    expect(planDailyReview([current, ...history], localDate(3, 18)).current?.id).toBe(current.id);
    expect(planDailyReview([{ ...current, status: "active", completedAt: null }, ...history], localDate(4)).current?.id)
      .toBe(current.id);
  });
});
