import { quizSchema, type Attempt, type Question, type Quiz, type QuizConfig } from "@/lib/domain/models";

const reviewIntervals = [1, 3, 7, 14, 30];
const dailyQuestionLimit = 5;

export interface ReviewEntry {
  question: Question;
  quiz: Quiz;
  dueAt: string;
  streak: number;
}

function countQuestionTypes(questions: Question[]): QuizConfig["counts"] {
  const counts = { single: 0, multiple: 0, boolean: 0, short: 0 };
  for (const question of questions) counts[question.type] += 1;
  return counts;
}

export function createMissedReviewQuiz(attempt: Attempt): Quiz | undefined {
  if (attempt.status !== "completed") return undefined;
  const quiz = attempt.quizSnapshot;
  const questions = quiz.questions.filter((question) => {
    const result = attempt.results[question.id];
    return result?.gradingStatus === "complete" && result.awardedPoints < result.maxPoints;
  });
  if (questions.length === 0) return undefined;

  return quizSchema.parse({
    ...quiz,
    id: `review-missed-${attempt.id}`,
    title: quiz.review?.kind === "missed" ? quiz.title : `错题重练 · ${quiz.title}`,
    config: { ...quiz.config, preset: "custom", counts: countQuestionTypes(questions) },
    questions,
    createdAt: new Date().toISOString(),
    review: { kind: "missed", originalAttemptId: attempt.id },
  });
}

function reviewDateKey(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function nextReviewDate(completedAt: string, streak: number) {
  const date = new Date(completedAt);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + reviewIntervals[streak]);
  return date.toISOString();
}

export function listReviewEntries(attempts: Attempt[]): ReviewEntry[] {
  const entries = new Map<string, ReviewEntry>();
  const completed = attempts
    .flatMap((attempt) => attempt.status === "completed" && attempt.completedAt
      ? [{ attempt, completedAt: attempt.completedAt }]
      : [])
    .sort((left, right) =>
      left.completedAt.localeCompare(right.completedAt) || left.attempt.id.localeCompare(right.attempt.id),
    );

  for (const { attempt, completedAt } of completed) {
    const guidedQuestions = new Set(attempt.assistance
      .filter((event) => event.mode === "guided")
      .map((event) => event.questionId));
    for (const question of attempt.quizSnapshot.questions) {
      const result = attempt.results[question.id];
      if (result?.gradingStatus !== "complete") continue;
      const existing = entries.get(question.id);
      const full = result.awardedPoints === result.maxPoints;
      if (full && (!existing || completedAt < existing.dueAt || guidedQuestions.has(question.id))) continue;

      const streak = full && existing ? Math.min(existing.streak + 1, reviewIntervals.length - 1) : 0;
      entries.set(question.id, {
        question: existing?.question ?? question,
        quiz: existing?.quiz ?? attempt.quizSnapshot,
        streak,
        dueAt: nextReviewDate(completedAt, streak),
      });
    }
  }

  return [...entries.values()].sort((left, right) =>
    left.dueAt.localeCompare(right.dueAt) || left.question.id.localeCompare(right.question.id),
  );
}

export function planDailyReview(attempts: Attempt[], now: Date) {
  const today = reviewDateKey(now);
  const dailyAttempts = attempts.filter((attempt) => attempt.quizSnapshot.review?.kind === "daily");
  const current = dailyAttempts.find((attempt) => attempt.status !== "completed")
    ?? dailyAttempts.find((attempt) => attempt.completedAt && reviewDateKey(new Date(attempt.completedAt)) === today);
  const entries = listReviewEntries(attempts);
  const due = entries.filter((entry) => entry.dueAt <= now.toISOString());
  const next = entries[due.length];
  const selection = due.slice(0, dailyQuestionLimit);

  if (current || selection.length === 0) return { current, dueCount: due.length, nextDueAt: next?.dueAt };

  const questions = selection.map((entry) => entry.question);
  const quiz = quizSchema.parse({
    schemaVersion: 1,
    id: `review-daily-${today}`,
    title: `今日复习 · ${today}`,
    sourceIds: [...new Set(selection.flatMap((entry) => entry.quiz.sourceIds))],
    selectedChapterIds: [...new Set(selection.flatMap((entry) => entry.quiz.selectedChapterIds))],
    config: {
      preset: "custom",
      counts: countQuestionTypes(questions),
      difficulty: "mixed",
      outputLanguage: selection[0].quiz.config.outputLanguage,
    },
    questions,
    createdAt: now.toISOString(),
    review: { kind: "daily" },
  });
  return { current, quiz, dueCount: due.length, nextDueAt: next?.dueAt };
}
