"use client";

import { withBasePath } from "@/lib/base-path";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import styles from "@/components/home-dashboard.module.css";
import type { Attempt } from "@/lib/domain/models";
import { planDailyReview } from "@/lib/review";
import { listAttempts, openReviewAttempt } from "@/lib/storage/database";

function formatAttemptDate(timestamp: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

export function HomeDashboard() {
  const router = useRouter();
  const [records, setRecords] = useState<Attempt[]>();
  const [starting, setStarting] = useState(false);
  const [reviewError, setReviewError] = useState("");

  useEffect(() => {
    let active = true;
    listAttempts()
      .then((records) => {
        if (active) setRecords(records);
      })
      .catch(() => {
        if (active) setReviewError("暂时无法读取本地复习记录。");
      });
    return () => {
      active = false;
    };
  }, []);

  const attempts = records?.slice(0, 4) ?? [];
  const review = useMemo(() => records && planDailyReview(records, new Date()), [records]);
  const reviewAttempt = review?.current;
  const reviewQuiz = review?.quiz;

  async function startDailyReview(requestedQuizId: string) {
    if (starting) return;
    setStarting(true);
    setReviewError("");
    try {
      const latest = await listAttempts();
      setRecords(latest);
      const { current, quiz } = planDailyReview(latest, new Date());
      const attempt = quiz?.id === requestedQuizId ? await openReviewAttempt(quiz) : current;
      if (attempt) {
        const path = `/attempt/${encodeURIComponent(attempt.id)}`;
        router.push(attempt.status === "completed" ? `${path}/results` : path);
      }
    } catch {
      setReviewError("暂时无法打开今日复习，请再试一次。");
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="home-layout">
      <section className="launch-panel" aria-labelledby="launch-title">
        <p className="launch-panel__folio">LEARNING FILE / 001</p>
        <div className="eyebrow">
          <span className="eyebrow__dot" aria-hidden="true" />
          主动回忆练习
        </div>
        <h1 id="launch-title">
          把读过的，<span>真正答出来。</span>
        </h1>
        <p className="launch-panel__lead">
          放进一篇技术文档、在线书籍或本地文件。先做题，再沿着答案和原文把没掌握的地方找出来。
        </p>
        <form className="source-form" action={withBasePath("/learn/new")} method="get">
          <label htmlFor="source-url">从一个公开链接开始</label>
          <div className="source-form__row">
            <input
              id="source-url"
              name="url"
              type="url"
              inputMode="url"
              placeholder="https://example.com/guide/chapter-1"
              autoComplete="url"
              required
            />
            <button className="button button--primary" type="submit">
              开始整理
              <span aria-hidden="true">→</span>
            </button>
          </div>
          <p className="field-hint">支持公开文章、GitHub Markdown、Docsify 和 VitePress 文档。</p>
        </form>
        <Link className="source-file-entry" href="/learn/new?mode=file">
          <strong>或导入本地文档</strong>
          <span>PDF · Word · Markdown</span>
          <span aria-hidden="true">→</span>
        </Link>
        <div className="trust-line" aria-label="隐私说明">
          <span>Key 不上云</span>
          <span>记录留本机</span>
          <span>答案有出处</span>
        </div>
      </section>

      <aside className="scoreboard" aria-labelledby="scoreboard-title">
        <div className="scoreboard__topline">
          <p>本次练习单</p>
          <span>OPEN</span>
        </div>
        <h2 id="scoreboard-title">一次十题，测出真正会的部分。</h2>
        <ol className="scoreboard__steps">
          <li>
            <strong>01</strong>
            <span>选章节</span>
          </li>
          <li>
            <strong>02</strong>
            <span>做测验</span>
          </li>
          <li>
            <strong>03</strong>
            <span>追问为什么</span>
          </li>
        </ol>
        <div className="scoreboard__streak">
          <span aria-hidden="true">↗</span>
          <p>
            <strong>理解，不靠猜。</strong>
            每道题都绑定原文证据。
          </p>
        </div>
      </aside>

      {review || reviewError ? (
        <section className={styles.dailyReview} aria-labelledby="daily-review-title">
          <div>
            <h2 id="daily-review-title">今日复习</h2>
            {reviewAttempt ? (
              <p>{reviewAttempt.status === "completed"
                ? `本组已完成 ${reviewAttempt.quizSnapshot.questions.length} 题。${review?.dueCount
                  ? `另有 ${review.dueCount} 题到期，今天可以先到这里。`
                  : "今天的到期题已全部完成。"}`
                : "你有一组复习还没完成。"}</p>
            ) : reviewQuiz ? (
              <p>有 {review.dueCount} 题待复习，本次练 {reviewQuiz.questions.length} 题。</p>
            ) : review?.nextDueAt ? (
              <p>今天无需复习。下次复习是 {new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" }).format(new Date(review.nextDueAt))}。</p>
            ) : review ? (
              <p>练习中未拿满分的题，会从次日开始安排复习。</p>
            ) : null}
          </div>
          {reviewAttempt || reviewQuiz ? (
            <div className={styles.reviewActions}>
              {review?.first && review.first.id !== reviewAttempt?.id ? (
                <Link href={`/attempt/${encodeURIComponent(review.first.id)}/results`}>查看首组结果</Link>
              ) : null}
              {reviewAttempt ? (
                <Link className="button button--secondary" href={
                  `/attempt/${encodeURIComponent(reviewAttempt.id)}${reviewAttempt.status === "completed" ? "/results" : ""}`
                }>
                  {reviewAttempt.status === "completed" ? "查看复习结果" : "继续复习"}
                </Link>
              ) : null}
              {reviewQuiz ? (
                <button className="button button--primary" type="button" onClick={() => void startDailyReview(reviewQuiz.id)} disabled={starting}>
                  {starting ? "正在准备复习…" : reviewAttempt ? `再练一组（${reviewQuiz.questions.length} 题）` : "开始复习"}
                </button>
              ) : null}
            </div>
          ) : null}
          {reviewError ? <p className="notice notice--error" role="alert">{reviewError}</p> : null}
        </section>
      ) : null}

      <section className="recent-section" aria-labelledby="recent-title">
        <div className="section-heading">
          <div>
            <p className="section-kicker">YOUR RUNS</p>
            <h2 id="recent-title">最近练习</h2>
          </div>
          <Link href="/history">查看全部</Link>
        </div>
        {attempts.length > 0 ? (
          <ul className="attempt-list">
            {attempts.map((attempt) => (
              <li key={attempt.id}>
                <Link href={attempt.status === "completed" ? `/attempt/${attempt.id}/results` : `/attempt/${attempt.id}`}>
                  <span className="attempt-list__score">
                    {attempt.score === null ? "—" : Math.round(attempt.score)}
                  </span>
                  <span className="attempt-list__body">
                    <strong>{attempt.quizSnapshot.title}</strong>
                    <small>{formatAttemptDate(attempt.updatedAt)}</small>
                  </span>
                  <span className="attempt-list__status">
                    {attempt.status === "completed" ? "查看复盘" : "继续作答"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="empty-run">
            <span className="empty-run__number" aria-hidden="true">
              00
            </span>
            <div>
              <h3>你的第一场还没开始</h3>
              <p>贴入刚读完的一章，十分钟后你会知道自己到底记住了什么。</p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
