/** The person's yes for one task, given here because nobody is there to ask while it runs. Personal only. */
export function MayAct({ value, onChange }: { value: boolean; onChange: (value: boolean) => void }) {
  return <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm">
    <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-accent" checked={value} onChange={(event) => onChange(event.target.checked)} />
    <span>
      May act without asking me
      <span className="block text-xs text-muted-foreground">{value ? "It can send, change, delete and spend for this task." : "It can look and write notes. Anything that needs your yes is skipped."}</span>
    </span>
  </label>;
}
