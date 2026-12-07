/**
 * Loading skeleton matching the Apple card geometry so zero layout shifts occur on arrival.
 */
export function SkeletonCard() {
  const block = "animate-skeleton rounded-full bg-fill";
  return (
    <div aria-busy className="card-rim flex h-full flex-col justify-between rounded-card bg-surface p-2.5">
      <div>
        <div className="flex items-center justify-between">
          <div className={`${block} h-[24px] w-[72px]`} />
          <div className={`${block} h-[24px] w-[84px]`} />
        </div>
        <div className="mt-2 flex items-center gap-1.5">
          <div className={`${block} size-[40px]`} />
          <div className="flex flex-col gap-0.75">
            <div className={`${block} h-[20px] w-[76px]`} />
            <div className={`${block} h-[14px] w-[112px]`} />
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1.5 py-2">
        <div className={`${block} h-[48px] w-[190px]`} />
        <div className={`${block} h-[24px] w-[116px]`} />
        <div className="animate-skeleton my-1 h-[108px] rounded-[18px] bg-fill" />
        <div className={`${block} h-[14px] w-full`} />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className={`${block} h-[5px] w-full`} />
        <div className="flex gap-1">
          <div className={`${block} h-[42px] flex-1`} />
          <div className={`${block} h-[42px] w-[96px]`} />
        </div>
      </div>
    </div>
  );
}
