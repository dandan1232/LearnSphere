"use client";

import { useRef, useState, type ChangeEvent } from "react";

import type { Attempt } from "@/lib/domain/models";
import { BackupPreviewChangedError, type LearningBackupPreview, type LearningRecordCounts } from "@/lib/storage/backup";
import { confirmLearningBackup, exportLearningBackup, previewLearningBackup } from "@/lib/storage/database";

import styles from "./learning-backup.module.css";

function summarize(records: LearningRecordCounts) {
  return `${records.sources} 份资料、${records.quizzes} 套题库、${records.attempts} 场练习、${records.tutorThreads} 段导师对话`;
}

function hasRecords(records: LearningRecordCounts) {
  return Object.values(records).some((count) => count > 0);
}

const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });
const scoreFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
const attemptStatuses = { active: "未完成", grading: "评分中", completed: "已完成" };

function attemptProgress(attempt: Attempt) {
  if (attempt.status === "completed" && attempt.score !== null) return `${scoreFormat.format(attempt.score)} 分`;

  const questions = attempt.quizSnapshot.questions;
  const answered = questions.filter(({ id, type }) => {
    const answer = attempt.answers[id];
    return type === "short" ? answer?.text.trim() : answer?.selectedOptionIds.length;
  }).length;
  return `已答 ${answered}/${questions.length} 题`;
}

function AttemptVersion({ attempt }: { attempt: Attempt }) {
  return (
    <>
      <span>{attemptStatuses[attempt.status]} · {attemptProgress(attempt)}</span>
      <span>更新于 <time dateTime={attempt.updatedAt}>{dateFormat.format(new Date(attempt.updatedAt))}</time></span>
    </>
  );
}

export function LearningBackup() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [operation, setOperation] = useState<"export" | "preview" | "restore" | null>(null);
  const [status, setStatus] = useState<{ error?: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState<LearningBackupPreview | null>(null);
  const [useBackup, setUseBackup] = useState<ReadonlySet<string>>(new Set());
  const [refreshRequired, setRefreshRequired] = useState(false);

  async function download() {
    setOperation("export");
    setStatus(null);
    try {
      const backup = await exportLearningBackup();
      const counts = {
        sources: backup.sources.length,
        quizzes: backup.quizzes.length,
        attempts: backup.attempts.length,
        tutorThreads: backup.tutorThreads.length,
      };
      if (!hasRecords(counts)) {
        setStatus({ text: "当前浏览器还没有学习数据可以备份。" });
        return;
      }

      const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `learnsphere-backup-${backup.exportedAt.slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      setStatus({ text: `已生成备份，包含 ${summarize(counts)}。` });
    } catch {
      setStatus({ error: true, text: "备份下载失败，请重试。" });
    } finally {
      setOperation(null);
    }
  }

  async function loadPreview(value: unknown) {
    setPreview(await previewLearningBackup(value));
    setUseBackup(new Set());
    setRefreshRequired(false);
  }

  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    setOperation("preview");
    setStatus(null);
    setPreview(null);
    try {
      let data: unknown;
      try {
        data = JSON.parse(await file.text());
      } catch {
        setStatus({ error: true, text: "无法读取备份文件，请选择 LearnSphere 导出的 JSON 文件。" });
        return;
      }

      await loadPreview(data);
    } catch (reason) {
      setStatus({
        error: true,
        text: reason instanceof Error ? reason.message : "预览失败，请重试。",
      });
    } finally {
      setOperation(null);
    }
  }

  async function refreshPreview() {
    if (!preview) return;
    setOperation("preview");
    setStatus(null);
    try {
      await loadPreview(preview.backup);
    } catch {
      setStatus({ error: true, text: "预览更新失败，请重试。" });
    } finally {
      setOperation(null);
    }
  }

  function selectVersion(id: string, useIncoming: boolean) {
    setUseBackup((previous) => {
      const next = new Set(previous);
      if (useIncoming) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function restore() {
    if (!preview || refreshRequired) return;
    setOperation("restore");
    setStatus(null);
    try {
      const { additions, replacedAttempts } = await confirmLearningBackup(preview, useBackup);
      const changes = [];
      if (hasRecords(additions)) changes.push(`已新增 ${summarize(additions)}`);
      if (replacedAttempts > 0) changes.push(`已使用备份版本恢复 ${replacedAttempts} 场练习`);
      setStatus({ text: changes.length ? `${changes.join("。 ")}。` : "本机已包含需要恢复的学习数据。" });
      setPreview(null);
    } catch (reason) {
      if (reason instanceof BackupPreviewChangedError) setRefreshRequired(true);
      setStatus({ error: true, text: reason instanceof Error ? reason.message : "恢复失败，请重试。" });
    } finally {
      setOperation(null);
    }
  }

  const previewHasAdditions = preview !== null && hasRecords(preview.additions);

  return (
    <section className={styles.backup} aria-labelledby="learning-backup-title">
      <h2 id="learning-backup-title">学习数据备份</h2>
      <p>下载资料正文、题库、练习记录和导师对话，换浏览器或设备时可以导入恢复。</p>
      <p>请妥善保管含有正文和对话的文件。</p>
      <div className={styles.actions}>
        <button className="button button--secondary" type="button" disabled={operation !== null} onClick={download}>
          {operation === "export" ? "正在生成备份…" : "下载备份"}
        </button>
        <button className="button button--secondary" type="button" disabled={operation !== null} onClick={() => fileInput.current?.click()}>
          {operation === "preview" ? "正在读取备份…" : "从备份恢复"}
        </button>
        <input ref={fileInput} type="file" accept=".json,application/json" aria-label="选择备份文件" hidden onChange={selectFile} />
      </div>
      {preview ? (
        <section className={styles.preview} aria-labelledby="backup-preview-title">
          <h3 id="backup-preview-title">恢复预览</h3>
          <p role="status">
            {previewHasAdditions || preview.attemptConflicts.length > 0
              ? `预计新增 ${summarize(preview.additions)}。`
              : "这份备份中的学习记录已存在。"}
          </p>
          {preview.attemptConflicts.length > 0 ? (
            <p>有 {preview.attemptConflicts.length} 场练习存在两个版本，默认保留本机记录。</p>
          ) : null}
          {preview.attemptConflicts.map(({ local, incoming }) => (
            <fieldset key={local.id} className={styles.conflict} disabled={operation !== null || refreshRequired}>
              <legend>{local.quizSnapshot.title} · {dateFormat.format(new Date(local.startedAt))}</legend>
              <div className={styles.versions}>
                <label className={styles.version}>
                  <input
                    type="radio"
                    name={`restore-${local.id}`}
                    checked={!useBackup.has(local.id)}
                    onChange={() => selectVersion(local.id, false)}
                  />
                  <span>
                    <strong>保留本机</strong>
                    <AttemptVersion attempt={local} />
                  </span>
                </label>
                <label className={styles.version}>
                  <input
                    type="radio"
                    name={`restore-${local.id}`}
                    checked={useBackup.has(local.id)}
                    onChange={() => selectVersion(local.id, true)}
                  />
                  <span>
                    <strong>使用备份版本</strong>
                    <AttemptVersion attempt={incoming} />
                  </span>
                </label>
              </div>
            </fieldset>
          ))}
          <div className={styles.actions}>
            <button
              className="button button--primary"
              type="button"
              disabled={operation !== null || refreshRequired || (!previewHasAdditions && useBackup.size === 0)}
              onClick={restore}
            >
              {operation === "restore" ? "正在恢复备份…" : "确认恢复"}
            </button>
            {refreshRequired ? (
              <button className="button button--secondary" type="button" disabled={operation !== null} onClick={refreshPreview}>
                重新查看预览
              </button>
            ) : null}
            <button
              className="button button--secondary"
              type="button"
              disabled={operation !== null}
              onClick={() => { setPreview(null); setStatus(null); }}
            >
              取消
            </button>
          </div>
        </section>
      ) : null}
      {status ? (
        <p className={`notice ${status.error ? "notice--error" : ""}`} role={status.error ? "alert" : "status"}>
          {status.text}
        </p>
      ) : null}
    </section>
  );
}
