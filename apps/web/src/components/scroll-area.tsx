/**
 * A vertical scroller inside a sheet. When its content overflows, a drag that starts here scrolls
 * it instead of dragging the sheet; only the grabber then moves the sheet.
 */
export function ScrollArea({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={`no-scrollbar min-h-0 touch-pan-y overflow-y-auto overscroll-contain ${className}`}
      onPointerDown={(e) => {
        if (e.currentTarget.scrollHeight > e.currentTarget.clientHeight) e.stopPropagation();
      }}
    >
      {children}
    </div>
  );
}
