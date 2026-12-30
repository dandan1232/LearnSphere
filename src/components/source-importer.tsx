"use client";

import { withBasePath } from "@/lib/base-path";
import { useRouter } from "next/navigation";
import { type ChangeEvent, type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  sourceDocumentSchema,
  sourceInspectionSchema,
  type SourceInspection,
} from "@/lib/domain/models";
import { putSource } from "@/lib/storage/database";

interface SourceImporterProps {
  initialUrl: string;
  initialMode?: "url" | "file";
}

interface ApiErrorBody {
  error?: { message?: string };
}

async function readApiError(response: Response, fallback: string) {
  try {
    const body = (await response.json()) as ApiErrorBody;
    return body.error?.message || fallback;
  } catch {
    return fallback;
  }
}

const adapterLabels: Record<SourceInspection["adapter"], string> = {
  docsify: "Docsify 书籍",
  github: "GitHub Markdown",
  documentation: "技术文档",
  article: "公开文章",
  pdf: "PDF 文档",
  docx: "Word 文档",
  markdown: "Markdown 文档",
};

export function SourceImporter({ initialUrl, initialMode = "url" }: SourceImporterProps) {
  const router = useRouter();
  const autoStarted = useRef(false);
  const [mode, setMode] = useState(initialMode);
  const [url, setUrl] = useState(initialUrl);
  const [inspection, setInspection] = useState<SourceInspection | null>(null);
  const [selectedChapterIds, setSelectedChapterIds] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState<"idle" | "inspecting" | "parsing" | "loading">("idle");
  const [error, setError] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [parseMessage, setParseMessage] = useState("");

  const inspect = useCallback(async (targetUrl: string) => {
    const normalizedUrl = targetUrl.trim();
    if (!normalizedUrl) return;
    setStatus("inspecting");
    setError("");
    setInspection(null);
    setSelectedChapterIds(new Set());
    setFilter("");
    setWarnings([]);

    try {
      const response = await fetch(withBasePath("/api/sources/inspect"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: normalizedUrl }),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response, "没有成功识别这个页面，请稍后重试。"));
      }

      const body = (await response.json()) as { source?: unknown };
      const parsedInspection = sourceInspectionSchema.parse(body.source);
      const defaults = parsedInspection.chapters.filter((chapter) => chapter.selected).map((chapter) => chapter.id);
      setInspection(parsedInspection);
      setSelectedChapterIds(new Set(defaults.length > 0 ? defaults : [parsedInspection.chapters[0].id]));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "没有成功识别这个页面，请稍后重试。");
    } finally {
      setStatus("idle");
    }
  }, []);

  useEffect(() => {
    if (initialMode === "file" || !initialUrl || autoStarted.current) return;
    autoStarted.current = true;
    void inspect(initialUrl);
  }, [initialUrl, initialMode, inspect]);

  function changeMode(nextMode: "url" | "file") {
    if (mode === nextMode) return;
    setMode(nextMode);
    setInspection(null);
    setSelectedChapterIds(new Set());
    setFilter("");
    setError("");
    setWarnings([]);
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setStatus("parsing");
    setParseMessage("正在准备文档解析器…");
    setInspection(null);
    setSelectedChapterIds(new Set());
    setFilter("");
    setError("");
    setWarnings([]);
    try {
      const { inspectLocalDocument } = await import("@/lib/sources/local-document");
      const result = await inspectLocalDocument(file, setParseMessage);
      setInspection(result.inspection);
      setWarnings(result.warnings);
      setSelectedChapterIds(new Set(result.inspection.chapters.filter((chapter) => chapter.selected).map((chapter) => chapter.id)));
    } catch (reason) {
      input.value = "";
      setError(reason instanceof Error ? reason.message : "文件读取失败，请检查文件后重试。");
    } finally {
      setStatus("idle");
    }
  }

  const filteredChapters = useMemo(() => {
    if (!inspection) return [];
    const normalizedFilter = filter.trim().toLocaleLowerCase();
    if (!normalizedFilter) return inspection.chapters;
    return inspection.chapters.filter((chapter) =>
      chapter.title.toLocaleLowerCase().includes(normalizedFilter),
    );
  }, [filter, inspection]);
  const previewSection = inspection?.sections.find((section) => selectedChapterIds.has(section.chapterId));

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void inspect(url);
  }

  function toggleChapter(chapterId: string) {
    setError("");
    setSelectedChapterIds((current) => {
      const next = new Set(current);
      if (next.has(chapterId)) {
        next.delete(chapterId);
      } else if (next.size < 8) {
        next.add(chapterId);
      } else {
        setError("一次最多选择 8 个章节，这样出题更快也更聚焦。");
      }
      return next;
    });
  }

  async function loadSelectedChapters() {
    if (!inspection || selectedChapterIds.size === 0) {
      setError("请至少选择一个章节。 ");
      return;
    }

    setStatus("loading");
    setError("");
    try {
      const selectedChapters = inspection.chapters.filter((chapter) => selectedChapterIds.has(chapter.id));
      if (mode === "file") {
        const { selectLocalChapters } = await import("@/lib/sources/local-document");
        const source = await selectLocalChapters(inspection, selectedChapterIds);
        await putSource(source);
        router.push(`/learn/${source.id}/configure`);
        return;
      }
      const response = await fetch(withBasePath("/api/sources/load"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          originalUrl: inspection.originalUrl,
          title: inspection.title,
          language: inspection.language,
          adapter: inspection.adapter,
          chapters: selectedChapters,
        }),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response, "章节加载失败，请稍后重试。"));
      }

      const body = (await response.json()) as { source?: unknown };
      const source = sourceDocumentSchema.parse(body.source);
      await putSource(source);
      router.push(`/learn/${source.id}/configure`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "章节加载失败，请稍后重试。");
      setStatus("idle");
    }
  }

  return (
    <div className="import-workspace">
      <header className="workspace-heading">
        <p className="section-kicker">SOURCE CHECK</p>
        <h1>先划定这次要掌握的范围。</h1>
        <p>粘贴公开链接，或导入本地文档。选择学习范围后，正文和记录保存在当前浏览器。</p>
      </header>

      <div className="source-mode" role="group" aria-label="导入方式">
        <button type="button" aria-pressed={mode === "url"} disabled={status !== "idle"} onClick={() => changeMode("url")}>
          网页链接
        </button>
        <button type="button" aria-pressed={mode === "file"} disabled={status !== "idle"} onClick={() => changeMode("file")}>
          本地文档
        </button>
      </div>

      {mode === "url" ? <form className="inspect-form" onSubmit={handleSubmit}>
        <label htmlFor="inspect-url">技术文档链接</label>
        <div className="inspect-form__row">
          <input
            id="inspect-url"
            type="url"
            inputMode="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://example.com/docs/chapter"
            required
            disabled={status !== "idle"}
          />
          <button className="button button--primary" type="submit" disabled={status !== "idle"}>
            {status === "inspecting" ? "正在识别章节…" : inspection ? "重新识别" : "识别章节"}
          </button>
        </div>
      </form> : (
        <div className="document-upload">
          <label htmlFor="document-file">选择要学习的文档</label>
          <input
            id="document-file"
            type="file"
            accept=".pdf,.docx,.md,.markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/markdown"
            disabled={status !== "idle"}
            aria-describedby="document-file-hint document-file-privacy"
            onChange={(event) => void importFile(event)}
          />
          <p id="document-file-hint" className="field-hint">支持 PDF、Word（.docx）和 Markdown，单个文件最多 20 MB。PDF 最多 200 页，扫描件需先识别文字。</p>
          <p id="document-file-privacy" className="field-hint">文件在浏览器内解析，不上传原件。生成题目时，选中的正文会发送给你配置的模型。</p>
        </div>
      )}

      {error ? (
        <div className="notice notice--error" role="alert">
          <strong>这一步没有完成</strong>
          <p>{error}</p>
        </div>
      ) : null}

      {status === "parsing" ? (
        <div className="reading-state" role="status" aria-live="polite">
          <span className="reading-state__counter">01</span>
          <div><strong>{parseMessage}</strong><p>正在提取正文并保留标题或页码，完成后可以预览、选择学习范围。</p></div>
        </div>
      ) : null}

      {warnings.length ? <div className="notice" role="status">{warnings.map((warning) => <p key={warning}>{warning}</p>)}</div> : null}

      {status === "inspecting" ? (
        <div className="reading-state" role="status" aria-live="polite">
          <span className="reading-state__counter">01</span>
          <div>
            <strong>正在检查页面结构</strong>
            <p>寻找正文、目录和可以单独读取的章节，通常需要几秒钟。</p>
          </div>
        </div>
      ) : null}

      {inspection ? (
        <section className="chapter-picker" aria-labelledby="chapter-picker-title">
          <div className="chapter-picker__summary">
            <div>
              <p className="source-badge">{adapterLabels[inspection.adapter]}</p>
              <h2 id="chapter-picker-title">{inspection.title}</h2>
              <p>
                找到 {inspection.chapters.length} 个可选章节 · 输出语言将跟随
                {inspection.language.startsWith("zh") ? "中文" : "原文"}
              </p>
            </div>
            <div className="selection-score" aria-label={`已选择 ${selectedChapterIds.size} 个章节`}>
              <strong>{String(selectedChapterIds.size).padStart(2, "0")}</strong>
              <span>已选择</span>
            </div>
          </div>

          {inspection.chapters.length > 10 ? (
            <div className="chapter-filter">
              <label htmlFor="chapter-filter">筛选目录</label>
              <input
                id="chapter-filter"
                type="search"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="输入章节名称"
              />
            </div>
          ) : null}

          <fieldset className="chapter-list">
            <legend className="visually-hidden">选择用于生成测验的章节</legend>
            {filteredChapters.map((chapter, index) => (
              <label
                key={chapter.id}
                className="chapter-option"
                style={{ "--chapter-depth": Math.min(chapter.depth, 3) } as React.CSSProperties}
              >
                <input
                  type="checkbox"
                  checked={selectedChapterIds.has(chapter.id)}
                  onChange={() => toggleChapter(chapter.id)}
                  disabled={status !== "idle"}
                />
                <span className="chapter-option__mark" aria-hidden="true" />
                <span className="chapter-option__index" aria-hidden="true">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span className="chapter-option__title">{chapter.title}</span>
                <span className="chapter-option__state">
                  {selectedChapterIds.has(chapter.id) ? "已加入" : "选择"}
                </span>
              </label>
            ))}
          </fieldset>

          {mode === "file" ? (
            <details className="source-preview">
              <summary>预览选中范围的正文</summary>
              <p className="field-hint">显示首段的前 2000 字，请确认文字识别正确。图片、图表和复杂版式不会保留。</p>
              {previewSection ? (
                <>
                  <strong>{previewSection.locator}</strong>
                  <p className="source-preview__text">{previewSection.text.slice(0, 2000)}</p>
                </>
              ) : <p>先选择一个章节，再预览正文。</p>}
            </details>
          ) : null}

          <div className="workspace-actionbar">
            <p>最多选择 8 章；建议一次聚焦 1–3 章。</p>
            <button
              className="button button--secondary"
              type="button"
              disabled={status !== "idle" || selectedChapterIds.size === 0}
              onClick={() => void loadSelectedChapters()}
            >
              {status === "loading" ? "正在保存正文…" : "确认范围，继续设置"}
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
