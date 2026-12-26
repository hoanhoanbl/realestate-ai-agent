"use client";

import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from "react";

export interface SignaturePadHandle {
  clear: () => void;
  // Ảnh PNG dạng data URL, hoặc null nếu khách chưa ký gì
  toDataUrl: () => string | null;
}

type Mode = "draw" | "type";

const WIDTH = 500;
const HEIGHT = 160;
const INK = "#0f172a";

const MODES: { value: Mode; label: string }[] = [
  { value: "draw", label: "Vẽ chữ ký" },
  { value: "type", label: "Gõ tên làm chữ ký" },
];

// Ô ký: vẽ bằng chuột, ngón tay, hoặc gõ tên cho người không vẽ được. Cả hai cách đều ra cùng một ảnh PNG
export default function SignaturePad({ ref, name = "", errorId }: { ref?: Ref<SignaturePadHandle>; name?: string; errorId?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [mode, setMode] = useState<Mode>("draw");
  const [typed, setTyped] = useState("");
  const [hasInk, setHasInk] = useState(false);
  const id = useId();

  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = INK;
    ctx.fillStyle = INK;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
  }, []);

  // Xoá ô rồi viết chữ (nếu có) vào giữa, tự thu nhỏ cho vừa bề ngang
  function paint(text: string) {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    const value = text.trim();
    if (value) {
      // Font có đủ dấu tiếng Việt, giống bản hợp đồng
      const font = (size: number) => `italic ${size}px "Times New Roman", "Noto Serif", "Liberation Serif", serif`;
      ctx.font = font(64);
      const size = Math.min(64, (64 * (WIDTH - 40)) / ctx.measureText(value).width);
      ctx.font = font(size);
      ctx.fillText(value, WIDTH / 2, HEIGHT / 2);
    }
    setHasInk(value !== "");
  }

  function type(text: string) {
    setTyped(text);
    paint(text);
  }

  function changeMode(next: Mode) {
    setMode(next);
    // Gõ tên: điền sẵn họ tên người ký vừa nhập ở trên
    if (next === "type") type(typed || name.trim());
    else paint("");
  }

  useImperativeHandle(ref, () => ({
    clear() {
      type("");
    },
    toDataUrl() {
      return hasInk ? (canvasRef.current?.toDataURL("image/png") ?? null) : null;
    },
  }));

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * WIDTH, y: ((e.clientY - rect.top) / rect.height) * HEIGHT };
  }

  function start(e: React.PointerEvent<HTMLCanvasElement>) {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx || mode !== "draw") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const { x, y } = point(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    // chấm một điểm để cú chạm nhẹ cũng thành nét
    ctx.lineTo(x + 0.01, y + 0.01);
    ctx.stroke();
    setHasInk(true);
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const { x, y } = point(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  }

  function end() {
    drawing.current = false;
  }

  const drawLabel = `Ô vẽ chữ ký, ${hasInk ? "đã có nét ký" : "đang trống"}`;
  const typeLabel = hasInk ? `Chữ ký: ${typed.trim()}` : "Chữ ký đang trống";

  return (
    <div className="space-y-2">
      <fieldset aria-describedby={errorId}>
        <legend className="sr-only">Cách ký</legend>
        <div className="flex flex-wrap gap-x-5">
          {MODES.map((m) => (
            <label key={m.value} className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-slate-700">
              <input type="radio" name={`${id}-mode`} value={m.value} checked={mode === m.value} onChange={() => changeMode(m.value)} className="h-4 w-4 accent-brand-600" />
              {m.label}
            </label>
          ))}
        </div>
      </fieldset>
      {mode === "type" && (
        <div>
          <label htmlFor={`${id}-text`} className="mb-1 block text-sm font-medium">
            Tên dùng làm chữ ký
          </label>
          <input
            id={`${id}-text`}
            value={typed}
            maxLength={60}
            autoComplete="off"
            aria-invalid={!!errorId}
            aria-describedby={errorId}
            onChange={(e) => type(e.target.value)}
            className="w-full min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
          />
        </div>
      )}
      <canvas
        ref={canvasRef}
        width={WIDTH}
        height={HEIGHT}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        role="img"
        aria-label={mode === "draw" ? drawLabel : typeLabel}
        className={`h-40 w-full rounded-lg border border-dashed bg-white ${mode === "draw" ? "touch-none" : ""} ${errorId ? "border-red-600" : "border-slate-500"}`}
      />
      <p className="text-xs text-slate-600">
        {mode === "draw" ? "Dùng chuột hoặc ngón tay để ký. Không vẽ được thì chọn “Gõ tên làm chữ ký”." : "Tên hiện trong khung sẽ được dùng làm chữ ký của anh/chị."}
      </p>
    </div>
  );
}
