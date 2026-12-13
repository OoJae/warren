import { type ReactNode, useState } from "react";

/** A small "copy" button that puts `text` on the clipboard. */
export function Copy(props: { text: string; label: string }): ReactNode {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="copy"
      aria-label={`Copy ${props.label}`}
      onClick={() => {
        void navigator.clipboard.writeText(props.text).then(() => {
          setDone(true);
          setTimeout(() => { setDone(false); }, 1200);
        });
      }}
    >
      {done ? "copied" : "copy"}
    </button>
  );
}
