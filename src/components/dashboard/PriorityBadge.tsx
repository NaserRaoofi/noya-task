import type { PriorityScore } from "@/types/domain";
import { BAND_LABEL, BAND_STYLES } from "./format";

/** Priority band shown as a dot + text label, never color alone — the dot is a reinforcing cue, not the only signal. */
export function PriorityBadge({ band }: { band: PriorityScore["band"] }) {
  const styles = BAND_STYLES[band];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${styles.bg} ${styles.text}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${styles.dot}`} aria-hidden="true" />
      {BAND_LABEL[band]}
    </span>
  );
}
