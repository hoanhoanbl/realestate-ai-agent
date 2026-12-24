import Icon from "./Icon";

export default function Stars({ value, className = "h-[18px] w-[18px]" }: { value: number; className?: string }) {
  return (
    <span className="inline-flex gap-0.5" role="img" aria-label={`${value} trên 5 sao`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Icon key={n} name="star" filled={n <= Math.round(value)} className={`${className} ${n <= Math.round(value) ? "text-amber-500" : "text-slate-300"}`} />
      ))}
    </span>
  );
}
