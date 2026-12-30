import { useState } from "react";

export function formatHookTime(seconds?: number) {
  if (seconds == null || !Number.isFinite(seconds)) return "";
  const minutes = Math.floor(seconds / 60);
  const rest = Number((seconds % 60).toFixed(6));
  return `${minutes}:${rest < 10 ? "0" : ""}${rest}`;
}

function parseHookTime(input: string) {
  const text = input.trim();
  if (!text) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
  const match = /^(\d+):([0-5]\d(?:\.\d+)?)$/.exec(text);
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}

export default function HookTimeInput({ value, onChange, label, placeholder, className }: {
  value?: number;
  onChange: (seconds?: number) => void;
  label: string;
  placeholder: string;
  className: string;
}) {
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const invalid = value !== undefined && !Number.isFinite(value);

  return (
    <>
      <input
        type="text"
        aria-label={label}
        aria-invalid={invalid}
        placeholder={placeholder}
        className={className}
        value={editing || invalid ? draft : formatHookTime(value)}
        onFocus={(event) => {
          setDraft(event.currentTarget.value);
          setEditing(true);
        }}
        onChange={(event) => {
          setDraft(event.target.value);
          onChange(parseHookTime(event.target.value));
        }}
        onBlur={() => setEditing(false)}
      />
      {invalid && <span role="alert" className="block pt-1 text-xs text-rose-600">กรอกแบบ 1:25 โดยวินาทีต้องอยู่ระหว่าง 00–59</span>}
    </>
  );
}
