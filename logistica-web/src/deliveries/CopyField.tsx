import { useRef, useState } from 'react';

/** A read-only field with a Copy button. Falls back to selecting the text when the clipboard is blocked. */
export function CopyField({ value }: { value: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      input.current?.select();
    }
  }

  return (
    <div className="dl-copy">
      <input ref={input} readOnly value={value} onFocus={(e) => e.currentTarget.select()} aria-label="Tracking link" />
      <button className="btn" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}
