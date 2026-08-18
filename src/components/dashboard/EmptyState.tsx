import type { ReactNode } from "react";

export function EmptyState({ message, action }: { message: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-neutral-300 px-4 py-8 text-center">
      <p className="text-sm text-neutral-500">{message}</p>
      {action}
    </div>
  );
}
