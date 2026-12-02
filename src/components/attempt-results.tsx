"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { TutorPanel } from "@/components/tutor-panel";
import { VariantPracticeButton } from "@/components/variant-practice-button";
import type { Attempt, QuestionResult } from "@/lib/domain/models";
import { attemptSchema } from "@/lib/domain/models";
import { createMissedReviewQuiz } from "@/lib/review";
import { getAttempt, listAttempts, openReviewAttempt, putAttempt } from "@/lib/storage/database";

const typeLabel = { single: "单选", multiple: "多选", boolean: "判断", short: "简答" } as const;

function latestVariationResults(attempts: Attempt[], originalAttemptId: string) {
  const results = new Map<string, { attemptId: string; completedAt: number; result: QuestionResult }>();
  for (const attempt of attempts) {
    const variation = attempt.quizSnapshot.variation;
    if (attempt.status !== "completed" || !attempt.completedAt || attempt.quizSnapshot.review ||
        variation?.originalAttemptId !== originalAttemptId) continue;
    const question = attempt.quizSnapshot.questions[0];
    const result = attempt.results[question?.id];
    if (result?.gradingStatus !== "complete") continue;

    const completedAt = Date.parse(attempt.completedAt);
    const previous = results.get(variation.originalQuestionId);
    if (!previous || completedAt > previous.completedAt) {
      results.set(variation.originalQuestionId, { attemptId: attempt.id, completedAt, result });
    }
  }
  return results;
}

function questionResultsUrl(attemptId: string, questionId: string) {
  return `/attempt/${encodeURIComponent(attemptId)}/results#question-${encodeURIComponent(questionId)}`;
}

export function AttemptResults({ attemptId }: { attemptId: string }) {
  const router = useRouter();
  const [attempt, setAttempt] = useState<Attempt | null | undefined>(undefined);
  const [originalAttempt, setOriginalAttempt] = useState<Attempt>();
  const [variationResults, setVariationResults] = useState<{
    attemptId: string;
    byQuestion: ReturnType<typeof latestVariationResults>;
  }>();
  const [tutorQuestionId, setTutorQuestionId] = useState("");
  const [highlightedQuestionId, setHighlightedQuestionId] = useState("");
  const [startingReview, setStartingReview] = useState(false);
  const [reviewError, setReviewError] = useState("");

  useEffect(() => {
    let active = true;
    getAttempt(attemptId)
      .then(async (record) => {
        const review = record?.quizSnapshot.review;
        const originalId = review?.kind === "missed"
          ? review.originalAttemptId
          : record?.quizSnapshot.variation?.originalAttemptId;
        const original = originalId ? await getAttempt(originalId).catch(() => undefined) : undefined;
        if (!active) return;
        setAttempt(record ?? null);
        setOriginalAttempt(original);
        const hash = decodeURIComponent(window.location.hash).replace(/^#question-/, "");
        setHighlightedQuestionId(hash);
      })
      .catch(() => {
        if (active) setAttempt(null);
      });
    listAttempts()
      .then((history) => {
        if (active) setVariationResults({ attemptId, byQuestion: latestVariationResults(history, attemptId) });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [attemptId]);

  useEffect(() => {
    if (!attempt || !highlightedQuestionId) return;
    const frame = window.requestAnimationFrame(() => {
      document
        .getElementById(`question-${highlightedQuestionId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [attempt, highlightedQuestionId]);

  const summary = useMemo(() => {
    if (!attempt) return { full: 0, partial: 0, wrong: 0 };
    return Object.values(attempt.results).reduce(
      (counts, result) => {
        if (result.gradingStatus !== "complete") return counts;
        if (result.awardedPoints === result.maxPoints) counts.full += 1;
        else if (result.awardedPoints > 0) counts.partial += 1;
        else counts.wrong += 1;
        return counts;
      },
      { full: 0, partial: 0, wrong: 0 },
    );
  }, [attempt]);

  async function startMissedReview() {
    if (!attempt || startingReview) return;
    setStartingReview(true);
    setReviewError("");
    try {
      const quiz = createMissedReviewQuiz(attempt);
      if (quiz) {
        const reviewAttempt = await openReviewAttempt(quiz);
        router.push(`/attempt/${encodeURIComponent(reviewAttempt.id)}`);
      }
    } catch {
      setReviewError("暂时无法打开错题重练，请再试一次。");
    } finally {
      setStartingReview(false);
    }
  }

  function recordAssistance(questionId: string) {
    if (!attempt) return;
    const nextAttempt = attemptSchema.parse({
      ...attempt,
      assistance: [
        ...attempt.assistance,
        { questionId, mode: "review", usedAt: new Date().toISOString() },
      ],
      updatedAt: new Date().toISOString(),
    });
    setAttempt(nextAttempt);
    void putAttempt(nextAttempt);
  }

  if (attempt === undefined) return <div className="reading-state" role="status">正在汇总本地成绩…</div>;
  if (attempt === null) {
    return <section className="placeholder-page"><h1>没有找到这份成绩。</h1><Link className="button button--secondary" href="/">返回学习台</Link></section>;
  }
  if (attempt.status !== "completed") {
    return <section className="placeholder-page"><h1>这场测验还没完成。</h1><Link className="button button--primary" href={`/attempt/${attempt.id}`}>继续作答</Link></section>;
  }
  const isMissedReview = attempt.quizSnapshot.review?.kind === "missed";
  const variation = attempt.quizSnapshot.variation;
  const originalQuestion = !isMissedReview && variation && originalAttempt?.status === "completed"
    ? originalAttempt.quizSnapshot.questions.find((question) => question.id === variation.originalQuestionId)
    : undefined;

  return (
    <section className="attempt-results">
      <header className="result-hero">
        <div>
          <p className="section-kicker">RUN COMPLETE</p>
          <h1>{attempt.quizSnapshot.title}</h1>
          <p>得分、评分理由和原文证据均已保存在当前浏览器。</p>
        </div>
        <div className="result-score" aria-label={`得分 ${attempt.score} 分`}>
          <strong>{Math.round(attempt.score ?? 0)}</strong>
          <span>/ 100</span>
        </div>
      </header>

      <dl className="result-summary">
        <div><dt>完全得分</dt><dd>{summary.full}</dd></div>
        <div><dt>部分得分</dt><dd>{summary.partial}</dd></div>
        <div><dt>未得分</dt><dd>{summary.wrong}</dd></div>
      </dl>

      <div className="result-heading">
        <div>
          <p className="section-kicker">QUESTION REVIEW</p>
          <h2>逐题评分</h2>
        </div>
        {summary.partial + summary.wrong > 0 ? (
          <button className="button button--primary" type="button" disabled={startingReview} onClick={() => void startMissedReview()}>
            {startingReview ? "正在准备重练…" : `重练未满分的 ${summary.partial + summary.wrong} 题`}
          </button>
        ) : <p>展开题目查看答案、理由与原文片段。</p>}
      </div>
      {reviewError ? <p className="notice notice--error" role="alert">{reviewError}</p> : null}

      <div className="result-list">
        {attempt.quizSnapshot.questions.map((question, index) => {
          const result = attempt.results[question.id];
          const answer = attempt.answers[question.id];
          const originalResult = isMissedReview ? originalAttempt?.results[question.id] : undefined;
          const latestVariation = variationResults?.attemptId === attempt.id
            ? variationResults.byQuestion.get(question.id)
            : undefined;
          if (!result) return null;
          const state = result.awardedPoints === result.maxPoints ? "full" : result.awardedPoints > 0 ? "partial" : "wrong";
          const selectedAnswer = question.options
            .filter((option) => answer?.selectedOptionIds.includes(option.id))
            .map((option) => `${option.id}. ${option.text}`)
            .join("；");
          const correctAnswer = question.options
            .filter((option) => question.correctOptionIds.includes(option.id))
            .map((option) => `${option.id}. ${option.text}`)
            .join("；");
          return (
            <details
              id={`question-${question.id}`}
              key={question.id}
              className="result-item"
              data-state={state}
              open={question.id === highlightedQuestionId || undefined}
            >
              <summary>
                <span>{String(index + 1).padStart(2, "0")}</span>
                <div>
                  <small>{typeLabel[question.type]} · {question.source.locator}</small>
                  <strong>{question.prompt}</strong>
                </div>
                <em>{result.awardedPoints} / {result.maxPoints}</em>
              </summary>
              <div className="result-item__body">
                <section>
                  <h3>你的答案</h3>
                  <p>{question.type === "short" ? answer?.text || "未作答" : selectedAnswer || "未作答"}</p>
                  {originalResult ? <p>上次得分 {originalResult.awardedPoints} / {originalResult.maxPoints}</p> : null}
                </section>
                {question.type === "short" ? (
                  <section>
                    <h3>评分理由</h3>
                    <p>{result.reasoning}</p>
                    <ul className="criterion-list">
                      {result.criteria.map((criterion) => (
                        <li key={criterion.criterionId}>
                          <strong>{criterion.awardedPoints} / {criterion.maxPoints}</strong>
                          <span>{criterion.reason}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : (
                  <section>
                    <h3>正确答案与解析</h3>
                    <p><strong>{correctAnswer}</strong> · {question.explanation}</p>
                  </section>
                )}
                <blockquote>
                  <strong>原文证据 · {question.source.locator}</strong>
                  <p>{question.source.excerpt}</p>
                </blockquote>
                <button className="tutor-review-button" type="button" onClick={() => setTutorQuestionId(question.id)}>
                  问 AI：为什么是这个答案？ →
                </button>
                {latestVariation ? (
                  <section>
                    <h3>{latestVariation.result.awardedPoints === latestVariation.result.maxPoints
                      ? "同知识点新题已答对"
                      : "同知识点新题未满分"}</h3>
                    <p>{latestVariation.result.awardedPoints} / {latestVariation.result.maxPoints} 分</p>
                    <Link href={questionResultsUrl(latestVariation.attemptId, latestVariation.result.questionId)}>
                      查看新题结果
                    </Link>
                  </section>
                ) : null}
                {state !== "full" && result.gradingStatus === "complete" ? (
                  <VariantPracticeButton attemptId={attempt.id} quiz={attempt.quizSnapshot} question={question} />
                ) : null}
              </div>
            </details>
          );
        })}
      </div>

      <div className="result-actions">
        {originalAttempt && isMissedReview ? (
          <Link className="button button--secondary" href={`/attempt/${encodeURIComponent(originalAttempt.id)}/results`}>
            查看上次结果
          </Link>
        ) : null}
        {originalAttempt && originalQuestion ? (
          <Link className="button button--secondary" href={questionResultsUrl(originalAttempt.id, originalQuestion.id)}>
            返回原题
          </Link>
        ) : null}
        <Link className="button button--secondary" href={`/quiz/${attempt.quizId}`}>再测一次</Link>
        <Link className="button button--primary" href="/history">查看练习记录 →</Link>
      </div>
      {tutorQuestionId ? (() => {
        const tutorQuestion = attempt.quizSnapshot.questions.find((item) => item.id === tutorQuestionId);
        if (!tutorQuestion) return null;
        return (
          <TutorPanel
            attempt={attempt}
            question={tutorQuestion}
            result={attempt.results[tutorQuestion.id] ?? null}
            mode="review"
            onClose={() => setTutorQuestionId("")}
            onUsed={() => recordAssistance(tutorQuestion.id)}
          />
        );
      })() : null}
    </section>
  );
}
