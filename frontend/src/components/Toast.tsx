import React, { useEffect, useState } from "react";

/**
 * Tiny toast system: module-level store, so any file can call
 * `toast.error("...")` without context plumbing. Render `<ToastHost />`
 * once (Dashboard) to display the queue.
 */

export type ToastKind = "info" | "error" | "success";

interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<(list: ToastItem[]) => void>();

function emit() {
  for (const l of listeners) l(items);
}

function push(kind: ToastKind, text: string, ttlMs: number) {
  const item = { id: nextId++, kind, text };
  items = [...items, item];
  emit();
  window.setTimeout(() => {
    items = items.filter((t) => t.id !== item.id);
    emit();
  }, ttlMs);
}

export const toast = {
  info: (text: string) => push("info", text, 3500),
  success: (text: string) => push("success", text, 3000),
  error: (text: string) => push("error", text, 6000),
  /** axios-ish failure helper: keep the message short and human */
  fromError: (fallback: string, err: unknown) => {
    const anyErr = err as { response?: { data?: { detail?: string } }; message?: string };
    const detail = anyErr?.response?.data?.detail || anyErr?.message;
    push("error", detail ? `${fallback}: ${detail}` : fallback, 6000);
  },
};

const KIND_CLS: Record<ToastKind, string> = {
  info: "border-gray-600 bg-gray-900/95 text-gray-200",
  success: "border-emerald-500/60 bg-emerald-950/95 text-emerald-100",
  error: "border-rose-500/60 bg-rose-950/95 text-rose-100",
};

const KIND_ICON: Record<ToastKind, string> = {
  info: "ℹ️",
  success: "✅",
  error: "⚠️",
};

export const ToastHost: React.FC = () => {
  const [list, setList] = useState<ToastItem[]>(items);
  useEffect(() => {
    listeners.add(setList);
    return () => {
      listeners.delete(setList);
    };
  }, []);

  if (!list.length) return null;
  return (
    <div className="fixed top-3 right-3 z-[80] flex flex-col gap-2 max-w-sm pointer-events-none">
      {list.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto px-3.5 py-2.5 rounded-lg border shadow-2xl text-xs flex items-start gap-2 animate-[slideIn_.18s_ease-out] ${KIND_CLS[t.kind]}`}
          role="status"
        >
          <span aria-hidden>{KIND_ICON[t.kind]}</span>
          <span className="leading-snug">{t.text}</span>
        </div>
      ))}
    </div>
  );
};

export default ToastHost;
