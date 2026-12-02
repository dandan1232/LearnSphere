import { quizSchema, type Attempt, type Question, type Quiz, type QuizConfig } from "@/lib/domain/models";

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
