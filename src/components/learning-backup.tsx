"use client";

import { useRef, useState, type ChangeEvent } from "react";

import type { LearningRecordCounts } from "@/lib/storage/backup";
import { exportLearningBackup, restoreLearningBackup } from "@/lib/storage/database";

import styles from "./learning-backup.module.css";

function summarize(records: LearningRecordCounts) {
  return `${records.sources} 份资料、${records.quizzes} 套题库、${records.attempts} 场练习、${records.tutorThreads} 段导师对话`;
}

export function LearningBackup() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [operation, setOperation] = useState<"export" | "restore" | null>(null);
  const [status, setStatus] = useState<{ error?: boolean; text: string } | null>(null);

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
      if (Object.values(counts).every((count) => count === 0)) {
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

  async function restore(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    setOperation("restore");
    setStatus(null);
    try {
      let data: unknown;
      try {
        data = JSON.parse(await file.text());
      } catch {
        setStatus({ error: true, text: "无法读取备份文件，请选择 LearnSphere 导出的 JSON 文件。" });
        return;
      }

      const counts = await restoreLearningBackup(data);
      if (Object.values(counts).every((count) => count === 0)) {
        setStatus({ text: "这份备份没有需要添加的新学习记录。" });
      } else {
        setStatus({ text: `已恢复 ${summarize(counts)}。` });
      }
    } catch (reason) {
      setStatus({
        error: true,
        text: reason instanceof Error ? reason.message : "恢复失败，请重试。",
      });
    } finally {
      setOperation(null);
    }
  }

  return (
    <section className={styles.backup} aria-labelledby="learning-backup-title">
      <h2 id="learning-backup-title">学习数据备份</h2>
      <p>下载资料正文、题库、练习记录和导师对话，换浏览器或设备时可以导入恢复。</p>
      <p>请妥善保管含有正文和对话的文件。导入时优先使用当前浏览器中已有的同一条记录。</p>
      <div className={styles.actions}>
        <button className="button button--secondary" type="button" disabled={operation !== null} onClick={download}>
          {operation === "export" ? "正在生成备份…" : "下载备份"}
        </button>
        <button className="button button--secondary" type="button" disabled={operation !== null} onClick={() => fileInput.current?.click()}>
          {operation === "restore" ? "正在恢复备份…" : "从备份恢复"}
        </button>
        <input ref={fileInput} type="file" accept=".json,application/json" aria-label="选择备份文件" hidden onChange={restore} />
      </div>
      {status ? (
        <p className={`notice ${status.error ? "notice--error" : ""}`} role={status.error ? "alert" : "status"}>
          {status.text}
        </p>
      ) : null}
    </section>
  );
}
