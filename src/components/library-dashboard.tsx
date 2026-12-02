"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import type { Attempt, SourceChapter, SourceDocument } from "@/lib/domain/models";
import { listReviewEntries } from "@/lib/review";
import { listAttempts, listSources } from "@/lib/storage/database";

import styles from "./library-dashboard.module.css";

const sourceLabels: Record<SourceDocument["adapter"], string> = {
  github: "GitHub",
  docsify: "Docsify",
  documentation: "在线文档",
  article: "网页文章",
  pdf: "PDF",
  docx: "Word",
  markdown: "Markdown",
};

const reviewDate = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" });

interface ChapterProgress {
  chapter: SourceChapter;
  configureSourceId: string | null;
  practiced: boolean;
  dueCount: number;
  nextDueAt: number | null;
}

function buildLibrary(sources: SourceDocument[], attempts: Attempt[], now: number) {
  const sourcesByUrl = new Map<string, SourceDocument[]>();
  for (const source of sources) {
    const url = new URL(source.url).href;
    const batches = sourcesByUrl.get(url);
    if (batches) batches.push(source);
    else sourcesByUrl.set(url, [source]);
  }

  const progressBySource = new Map<string, Map<string, ChapterProgress>>();
  const items = [...sourcesByUrl].map(([url, batches]) => {
    const chapters = new Map<string, ChapterProgress>();
    // Add chapters in import order and use the most recent batch with text for each link.
    for (const source of batches.toReversed()) {
      const batchChapters = new Map<string, ChapterProgress>();
      for (const chapter of source.chapters) {
        const progress = chapters.get(chapter.id) ?? {
          chapter, configureSourceId: null, practiced: false, dueCount: 0, nextDueAt: null,
        };
        progress.chapter = chapter;
        chapters.set(chapter.id, progress);
        batchChapters.set(chapter.id, progress);
      }

      const progressBySection = new Map<string, ChapterProgress>();
      for (const section of source.sections) {
        const progress = batchChapters.get(section.chapterId);
        if (progress) {
          progress.configureSourceId = source.id;
          progressBySection.set(section.id, progress);
        }
      }
      progressBySource.set(source.id, progressBySection);
    }
    return { url, source: batches[0], singleBatch: batches.length === 1, chapters: [...chapters.values()] };
  });

  for (const attempt of attempts) {
    if (attempt.status !== "completed") continue;
    const quiz = attempt.quizSnapshot;
    for (const sourceId of quiz.sourceIds) {
      const sections = progressBySource.get(sourceId);
      if (!sections) continue;
      for (const question of quiz.questions) {
        const progress = sections.get(question.source.sectionId);
        if (progress && attempt.results[question.id]?.gradingStatus === "complete") progress.practiced = true;
      }
    }
  }

  for (const { question, quiz, dueAt } of listReviewEntries(attempts)) {
    const reviewTime = Date.parse(dueAt);
    const matchedChapters = new Set<ChapterProgress>();
    for (const sourceId of quiz.sourceIds) {
      const progress = progressBySource.get(sourceId)?.get(question.source.sectionId);
      if (progress) matchedChapters.add(progress);
    }
    for (const progress of matchedChapters) {
      if (reviewTime <= now) {
        progress.dueCount += 1;
      } else if (progress.nextDueAt === null || reviewTime < progress.nextDueAt) {
        progress.nextDueAt = reviewTime;
      }
    }
  }

  return items;
}

export function LibraryDashboard() {
  const [items, setItems] = useState<ReturnType<typeof buildLibrary> | null>();
  const [readVersion, setReadVersion] = useState(0);

  useEffect(() => {
    let active = true;
    async function readLibrary() {
      try {
        const [sources, attempts] = await Promise.all([listSources(), listAttempts()]);
        if (active) setItems(buildLibrary(sources, attempts, Date.now()));
      } catch {
        if (active) setItems(null);
      }
    }
    void readLibrary();
    return () => {
      active = false;
    };
  }, [readVersion]);

  return (
    <section className={styles.library} aria-labelledby="library-title">
      <header className={styles.header}>
        <div>
          <h1 id="library-title">我的资料</h1>
          <p>查看已保存的资料和章节进度，随时用同一份原文继续出题。</p>
        </div>
        <Link className="button button--primary" href="/learn/new">导入资料</Link>
      </header>

      {items === undefined ? (
        <p className={styles.feedback} role="status">正在读取本地资料…</p>
      ) : items === null ? (
        <div className={styles.feedback} role="alert">
          <p>暂时无法读取本地资料。</p>
          <button
            className="button button--secondary"
            type="button"
            onClick={() => {
              setItems(undefined);
              setReadVersion((version) => version + 1);
            }}
          >
            重试
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className={styles.feedback}>
          <h2>还没有保存的资料</h2>
          <p>导入网页或本地文档，确认学习范围后即可在这里找到它。</p>
        </div>
      ) : (
        <ul className={styles.sourceList}>
          {items.map(({ url, source, singleBatch, chapters }, index) => {
            const practiced = chapters.filter((chapter) => chapter.practiced).length;
            const due = chapters.reduce((count, chapter) => count + chapter.dueCount, 0);
            return (
              <li key={url} className={styles.source}>
                <div className={styles.sourceHeader}>
                  <div>
                    <p className={styles.sourceType}>{sourceLabels[source.adapter]}</p>
                    <h2>{source.title}</h2>
                  </div>
                  {singleBatch ? (
                    <Link className="button button--secondary" href={`/learn/${encodeURIComponent(source.id)}/configure`}>
                      继续出题
                    </Link>
                  ) : null}
                </div>
                <details className={styles.chapters} open={index === 0}>
                  <summary>
                    <span>{chapters.length} 个章节 · {practiced} 个练过</span>
                    {due > 0 ? <span className={styles.due}>{due} 题待复习</span> : null}
                  </summary>
                  <ul>
                    {chapters.map(({ chapter, configureSourceId, practiced, dueCount, nextDueAt }) => (
                      <li key={chapter.id} className={styles.chapter}>
                        <div>
                          <strong>{chapter.title}</strong>
                          <p>
                            {practiced ? "练过" : "未练"}
                            {dueCount > 0 ? <span className={styles.due}> · {dueCount} 题待复习</span>
                              : nextDueAt !== null ? ` · 下次复习 ${reviewDate.format(nextDueAt)}` : null}
                          </p>
                        </div>
                        {configureSourceId ? (
                          <Link
                            className={styles.chapterLink}
                            href={`/learn/${encodeURIComponent(configureSourceId)}/configure?chapter=${encodeURIComponent(chapter.id)}`}
                            aria-label={`为${chapter.title}出题`}
                          >
                            按章出题
                          </Link>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
