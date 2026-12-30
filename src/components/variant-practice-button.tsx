"use client";

import { withBasePath } from "@/lib/base-path";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { aiApiErrorSchema, aiProviderCredentialsSchema, type QuizVariation } from "@/lib/ai/contracts";
import { quizSchema, type Question, type Quiz, type QuizConfig } from "@/lib/domain/models";
import { getSource, putQuiz } from "@/lib/storage/database";
import { loadApiKey, loadAppSettings } from "@/lib/storage/settings";

async function findQuestionSource(quiz: Quiz, question: Question) {
  const sources = await Promise.all(quiz.sourceIds.map((sourceId) => getSource(sourceId)));
  for (const source of sources) {
    if (!source) continue;
    const section = source.sections.find((candidate) =>
      candidate.id === question.source.sectionId &&
      candidate.locator === question.source.locator &&
      candidate.text.replace(/\s+/g, " ").startsWith(question.source.excerpt),
    );
    const chapter = source.chapters.find((candidate) => candidate.id === section?.chapterId);
    if (section && chapter) return { ...source, chapters: [chapter], sections: [section] };
  }
  throw new Error("没有找到这道题对应的原文，请重新导入资料并生成测验。");
}

export function VariantPracticeButton({ attemptId, quiz, question }: { attemptId: string; quiz: Quiz; question: Question }) {
  const router = useRouter();
  const request = useRef<AbortController | null>(null);
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState<{ text: string; needsSettings?: boolean } | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function generate() {
    if (request.current) return;
    const { baseUrl, model } = loadAppSettings().provider;
    const provider = aiProviderCredentialsSchema.safeParse({ baseUrl, model, apiKey: loadApiKey() });
    if (!provider.success) {
      setNotice({ text: "换题需要先连接模型。", needsSettings: true });
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setNotice(null);
    setGenerating(true);
    try {
      const source = await findQuestionSource(quiz, question);
      const config: QuizConfig = {
        preset: "custom",
        counts: { single: 0, multiple: 0, boolean: 0, short: 0, [question.type]: 1 },
        difficulty: question.difficulty,
        outputLanguage: quiz.config.outputLanguage,
      };
      const variation: QuizVariation = {
        originalPrompt: question.prompt,
        knowledgeTags: question.knowledgeTags,
      };
      const response = await fetch(withBasePath("/api/ai/generate"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: provider.data, source, config, variation }),
        signal: controller.signal,
      });
      const body = await response.json().catch(() => null) as { quiz?: unknown } | null;
      if (!response.ok) {
        const error = aiApiErrorSchema.safeParse(body);
        throw new Error(error.success ? error.data.error.message : "新题生成失败，请重试。");
      }
      const newQuiz = quizSchema.safeParse(body?.quiz);
      if (!newQuiz.success) throw new Error("新题格式有误，请重试。");
      if (controller.signal.aborted) return;
      await putQuiz({
        ...newQuiz.data,
        variation: { originalAttemptId: attemptId, originalQuestionId: question.id },
      });
      if (!controller.signal.aborted) router.push(`/quiz/${encodeURIComponent(newQuiz.data.id)}`);
    } catch (error) {
      if (!controller.signal.aborted) {
        setNotice({ text: error instanceof Error ? error.message : "新题生成失败，请重试。" });
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setGenerating(false);
      }
    }
  }

  return (
    <div>
      <button className="button button--secondary" type="button" onClick={() => void generate()} disabled={generating}>
        {generating ? "正在生成新题…" : "同知识点换题"}
      </button>
      {generating ? <p role="status">正在依据原文换一个场景出题。</p> : null}
      {notice ? (
        <div className="notice notice--error" role="alert">
          <p>{notice.text}</p>
          {notice.needsSettings ? <Link href="/settings">打开模型设置</Link> : null}
        </div>
      ) : null}
    </div>
  );
}
