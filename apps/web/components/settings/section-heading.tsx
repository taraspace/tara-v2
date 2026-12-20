export function SectionHeading({ title, description }: { title: string; description: string }) {
  return <div className="mb-4 sm:mb-6">
    <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
    <p className="mt-1 text-sm text-muted-foreground">{description}</p>
  </div>;
}
