/**
 * Loading state: the card's exact layout with blocks in place of content, so nothing shifts when
 * data lands. The pulse is opacity-only and stops under reduced motion.
 */
export function SkeletonCard() {
  const block = "animate-skeleton rounded-full bg-border";
  return (
    <div aria-busy className="flex h-full flex-col rounded-card border border-border bg-surface p-3">
      <div className={`${block} h-3 w-8`} />
      <div className={`${block} mt-2 h-3.5 w-12`} />
      <div className="flex flex-1 flex-col justify-center py-3">
        <div className={`${block} h-8 w-24`} />
        <div className={`${block} mt-1 h-2.5 w-14`} />
        <div className="animate-skeleton mt-4 h-15 rounded-card bg-border" />
      </div>
      <div>
        <div className={`${block} h-0.5 w-full`} />
        <div className={`${block} mt-1 h-2.5 w-18`} />
        <div className={`${block} mt-3 h-6 w-full`} />
      </div>
    </div>
  );
}
