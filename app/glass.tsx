"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Sheet } from "./ui";

type Question = {
  title: string;
  message: string;
  action: string;
  reason?: boolean;
  dismiss?: string;
};

// Mount outside any existing form. Escape, close and backdrop all mean cancel.
export function useQuestion() {
  const [question, setQuestion] = useState<Question | null>(null);
  const [reason, setReason] = useState("");
  const reply = useRef<((answer: string | null) => void) | null>(null);
  useEffect(
    () => () => {
      reply.current?.(null);
      reply.current = null;
    },
    [],
  );
  function ask(q: Question) {
    return new Promise<string | null>((resolve) => {
      if (reply.current) {
        resolve(null);
        return;
      }
      reply.current = resolve;
      setReason("");
      setQuestion(q);
    });
  }
  function finish(value: string | null) {
    const resolve = reply.current;
    reply.current = null;
    setQuestion(null);
    resolve?.(value);
  }
  const confirmation =
    question &&
    createPortal(
      <Sheet
        key={question.title}
        title={question.title}
        onClose={() => finish(null)}
      >
        <p>{question.message}</p>
        {question.reason && (
          <label>
            Reason
            <textarea
              rows={3}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        )}
        <div className="decision-actions">
          <button className="secondary" onClick={() => finish(null)}>
            {question.dismiss || "Cancel"}
          </button>
          <button
            className="primary"
            disabled={question.reason && !reason.trim()}
            onClick={() =>
              finish(question.reason ? reason.trim() : "confirmed")
            }
          >
            {question.action}
          </button>
        </div>
      </Sheet>,
      document.body,
    );
  return { ask, confirmation };
}

// Move the highlight on the current control without rerendering the page.
export function GlassLight() {
  useEffect(() => {
    const still = matchMedia(
      "(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (forced-colors: active)",
    );
    let frame = 0,
      active: HTMLElement | null = null;
    function clear() {
      cancelAnimationFrame(frame);
      active?.style.removeProperty("--light-x");
      active = null;
    }
    function follow(e: PointerEvent) {
      if (still.matches || !(e.target instanceof Element)) return;
      const control = e.target.closest<HTMLElement>(
        "button:not(:disabled), a:not(.brand),summary",
      );
      if (active !== control) clear();
      if (!control) return;
      active = control;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = control.getBoundingClientRect();
        if (r.width)
          control.style.setProperty(
            "--light-x",
            Math.round((100 * (e.clientX - r.left)) / r.width) + "%",
          );
      });
    }
    function move(e: PointerEvent) {
      if (e.pointerType === "mouse") follow(e);
    }
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerdown", follow, { passive: true });
    document.addEventListener("pointerup", clear);
    document.addEventListener("pointercancel", clear);
    document.addEventListener("pointerleave", clear);
    still.addEventListener("change", clear);
    return () => {
      clear();
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerdown", follow);
      document.removeEventListener("pointerup", clear);
      document.removeEventListener("pointercancel", clear);
      document.removeEventListener("pointerleave", clear);
      still.removeEventListener("change", clear);
    };
  }, []);
  return null;
}
