"use client";

import { Check, ChevronDown, ChevronLeft, ChevronRight, Cpu, Search } from "lucide-react";
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { cacheModels, cachedModels, groupByMaker, listModels, shownModels, type Model } from "@/lib/chat/models";
import { isRecent, markRead } from "@/lib/recent";
import { useHiddenModels } from "@/hooks/use-hidden-models";
import { useTeamStore } from "@/stores/team-store";
import { useHiddenModelsStore } from "@/stores/hidden-models-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { EFFORTS, effortFor } from "@/lib/chat/efforts";
import type { ChatEffort } from "@tara/sdk";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { useSidebar } from "@tara/ui/ui/sidebar";

/** Models matching the search, in maker-then-id order; flat keeps keyboard order. */
function filtered(models: readonly Model[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = models.filter((model) => words.every((word) => `${model.id} ${model.owned_by}`.toLowerCase().includes(word)));
  return groupByMaker(hits).flatMap((group) => group.models);
}

const RECENT_KEY = "tara:v2:recent-models";
const FEATURED = 4;
const readRecent = (): string[] => {
  try { const saved = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]"); return Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []; } catch { return []; }
};
const remember = (id: string) => {
  try { window.localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter((other) => other !== id)].slice(0, 8))); } catch { /* private mode */ }
};

/** One model in the whole list. Drawn again only when it changes, so moving over a long list stays quick. */
const ModelRow = memo(function ModelRow({ option, index, id, active, chosen, compact }: { option: Model; index: number; id: string; active: boolean; chosen: boolean; compact: boolean }) {
  return <div
    id={id}
    role="option"
    aria-selected={chosen}
    data-index={index}
    className={`flex cursor-pointer items-center rounded-lg leading-tight ${compact ? "min-h-8 gap-1.5 px-2 py-1 text-xs" : "min-h-10 gap-2 px-2 py-1.5 text-[13px]"} ${active ? "bg-muted text-foreground" : ""}`}
  >
    <span className="min-w-0 flex-1 truncate font-medium">{option.id}</span>
    <span className="max-w-[42%] shrink-0 truncate text-[11px] text-muted-foreground">{option.owned_by}</span>
    {chosen ? <Check className="size-3.5 shrink-0 text-accent" aria-hidden="true" /> : null}
  </div>;
});
/** The place in the list of the row under the pointer. */
const rowAt = (target: EventTarget) => {
  const index = (target as Element).closest<HTMLElement>("[data-index]")?.dataset.index;
  return index === undefined ? null : Number(index);
};

/**
 * Chooses which model the next message uses. A short menu above the composer: the
 * default and the models this browser used last (up to four, keys 1-4), then Effort
 * for the current model and "More models" for the whole list with search. Stays visible
 * while the list loads or after it fails: the menu then says so and offers Retry, and
 * a failed load never blocks chatting (the model in use still sends). It opens as the finger or button goes down, with
 * no fade: this is pressed often. While a reply is written it chooses for the next message; that reply keeps its own.
 */
const MODELS_READ = "models";

export const ModelPicker = memo(function ModelPicker({ className }: { className?: string }) {
  const sidebar = useSidebar();
  const compact = !sidebar.isMobile && sidebar.state === "expanded";
  const signedIn = useWorkspaceStore((state) => state.viewer.status === "user");
  const chosen = useWorkspaceStore((state) => state.model);
  // In a team, only the models it allows.
  const only = useTeamStore((state) => state.controls?.models ?? null);
  const setModel = useWorkspaceStore((state) => state.setModel);
  const savedEffort = useWorkspaceStore((state) => state.effort);
  const setEffort = useWorkspaceStore((state) => state.setEffort);
  const setLevels = useWorkspaceStore((state) => state.setLevels);
  // Paint from the last list this browser saw; the effect below refreshes it in the background.
  const [served, setModels] = useState<Model[]>(cachedModels);
  const { hidden } = useHiddenModels();
  // A team decides for its sessions; elsewhere the person's own list (Settings, Models).
  const models = useMemo(() => (only ? served.filter((other) => only.includes(other.id)) : shownModels(served, hidden)), [only, served, hidden]);
  // The person's own choice is kept for elsewhere; here the first allowed one stands in for it.
  const model = only && chosen && !only.includes(chosen) ? (models[0]?.id ?? only[0]) : chosen;
  // Whether the list is being fetched, why the last fetch failed (null when it did not), and a counter Retry bumps to fetch again.
  const [loading, setLoading] = useState(() => !isRecent(MODELS_READ));
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [view, setView] = useState<"main" | "effort" | "more">("main");
  const [recent, setRecent] = useState<string[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // The press already opened or closed the menu, so the click that ends it does nothing.
  const pressed = useRef(false);
  const listId = useId();

  useEffect(() => {
    if (!signedIn) return;
    const cached = cachedModels();
    if (cached.length) setLevels(cached);
    // Another chat was just opened: the list is the one this page read a moment ago. Retry always asks.
    if (cached.length && !attempt && isRecent(MODELS_READ)) return;
    const controller = new AbortController();
    listModels(undefined, controller.signal).then(
      (list) => {
        if (controller.signal.aborted) return;
        setLoading(false);
        // An empty list keeps whatever was cached and says so, so the picker never goes blank.
        if (list.length === 0) { setError("No models are available right now."); return; }
        cacheModels(list);
        markRead(MODELS_READ);
        setModels(list);
        setLevels(list);
        // A saved choice that is no longer served gives way to the first model.
        const saved = useWorkspaceStore.getState().model;
        const first = shownModels(list, useHiddenModelsStore.getState().hidden)[0];
        if (first && !list.some((other) => other.id === saved)) setModel(first.id);
      },
      () => {
        if (controller.signal.aborted) return;
        setLoading(false);
        setError("Couldn't load models.");
      },
    );
    return () => controller.abort();
  }, [signedIn, setModel, setLevels, attempt]);

  // The chosen model was hidden, here or on another device: the first one shown takes its place.
  useEffect(() => {
    if (!only && chosen && models[0] && served.some((other) => other.id === chosen) && !models.some((other) => other.id === chosen)) setModel(models[0].id);
  }, [only, chosen, models, served, setModel]);

  // A click or tap anywhere else closes the menu.
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  // Keep the menu over the message box: past its edge a narrow column would cut it off. Then the keyboard goes to it.
  useLayoutEffect(() => {
    const node = menu.current;
    if (!open || !node) return;
    node.style.left = "0px";
    const edge = node.closest("[data-composer]")?.getBoundingClientRect().right ?? window.innerWidth - 8;
    const over = node.getBoundingClientRect().right - edge;
    if (over > 0) node.style.left = `${-over}px`;
    // It opens upwards: in a short window it is only as tall as the room above the button.
    node.style.maxHeight = "";
    const room = (button.current?.getBoundingClientRect().top ?? 0) - 16;
    if (node.offsetHeight > room) node.style.maxHeight = `${room}px`;
    if (view !== "more" && !node.contains(document.activeElement)) node.focus();
  }, [open, view, compact]);

  const flat = useMemo(() => (open && view === "more" ? filtered(models, query) : []), [open, view, models, query]);

  if (!signedIn) return null;
  const hasModels = models.length > 0;
  const current = models.find((other) => other.id === model);
  const searchable = models.length > 6;
  // The first model is the default; then the ones used last, then list order, up to four.
  const featured = [...new Set([models[0]?.id, model, ...recent, ...models.map((other) => other.id)])]
    .filter((id): id is string => !!id && models.some((other) => other.id === id)).slice(0, FEATURED)
    .map((id) => models.find((other) => other.id === id)!);
  const hasMore = models.length > featured.length;
  const levels = current?.efforts?.length
    ? EFFORTS.filter((choice) => choice.value === undefined || current.efforts?.includes(choice.value as ChatEffort)) : [];
  const effective = effortFor(savedEffort, current?.efforts);
  const effortLabel = EFFORTS.find((choice) => choice.value === effective)?.label ?? "Auto";

  const show = () => {
    setQuery("");
    setView("main");
    setRecent(readRecent());
    setActive(0);
    setOpen(true);
  };
  const close = () => { setOpen(false); button.current?.focus(); };
  const choose = (id: string) => {
    const next = models.find((option) => option.id === id)?.efforts;
    // The saved effort carries over only where the new model takes it; otherwise Auto.
    setEffort(effortFor(savedEffort, next));
    setModel(id);
    remember(id);
    close();
  };
  const chooseLevel = (value: ChatEffort | undefined) => { setEffort(value); setView("main"); setActive(0); };
  const keys = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation();
      if (view === "main") close(); else { setView("main"); setActive(0); }
      return;
    }
    // Retry is a real button: Enter must reach it, not be taken as a menu choice.
    if ((event.target as HTMLElement).dataset?.retry !== undefined) return;
    // With no list there is nothing to choose; only Escape and Retry work.
    if (!hasModels) return;
    if (view === "main" && /^[1-4]$/.test(event.key) && featured[Number(event.key) - 1]) {
      event.preventDefault(); choose(featured[Number(event.key) - 1].id); return;
    }
    const size = view === "more" ? flat.length : view === "effort" ? levels.length : featured.length + (levels.length ? 1 : 0) + (hasMore ? 1 : 0);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!size) return;
      const next = (active + (event.key === "ArrowDown" ? 1 : -1) + size) % size;
      setActive(next);
      if (view === "more") document.getElementById(`${listId}-${flat[next].id}`)?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (view === "more") { if (flat[active]) choose(flat[active].id); return; }
    if (view === "effort") { if (levels[active]) chooseLevel(levels[active].value); return; }
    if (active < featured.length) choose(featured[active].id);
    else if (levels.length && active === featured.length) { setView("effort"); setActive(0); }
    else { setView("more"); setQuery(""); setActive(0); }
  };
  const row = (on: boolean) => `flex w-full cursor-pointer items-center rounded-lg text-left outline-none ${compact ? "min-h-8 gap-1.5 px-2 py-1 text-xs" : "min-h-10 gap-2 px-3 py-2 text-sm"} ${on ? "bg-accent/15 text-foreground" : ""}`;
  // Without a model yet (the list has not loaded, or failed) the trigger stays visible but cannot send a choice.
  const retry = () => { setLoading(true); setError(null); setAttempt((count) => count + 1); };
  // Shown while the list loads or when it failed; with a cached list, a failure keeps the list usable and offers Retry.
  const status = loading && !hasModels ? <p role="status" className={`text-muted-foreground ${compact ? "px-2 py-2 text-xs" : "px-3 py-2.5 text-sm"}`}>Loading models…</p>
    : error ? <div role="alert" className={`flex items-center justify-between gap-2 border-b border-border text-destructive ${compact ? "px-2 py-1.5 text-xs" : "px-3 py-2 text-sm"}`}>
      <span className="min-w-0">{error}</span>
      <button type="button" data-retry="" disabled={loading} onClick={retry} className={`shrink-0 rounded-md border border-border bg-card px-2 font-medium text-foreground hover:bg-muted disabled:opacity-50 ${compact ? "h-6 text-[11px]" : "h-7 text-xs"}`}>{loading ? "Retrying…" : "Retry"}</button>
    </div> : null;
  const back = (label: string) => <button type="button" onClick={() => { setView("main"); setActive(0); }} className={`flex w-full shrink-0 items-center gap-1.5 border-b border-border text-muted-foreground hover:text-foreground ${compact ? "h-8 px-2 text-[11px]" : "h-9 px-2.5 text-xs"}`}>
    <ChevronLeft className="size-3.5" aria-hidden="true" />{label}
  </button>;

  return <div ref={root} className={`relative min-w-0 ${className ?? ""}`} onKeyDown={open ? keys : undefined}>
    <button
      ref={button}
      type="button"
      disabled={!model}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={current ? `Model: ${current.id} by ${current.owned_by}` : model ? `Model: ${model}` : loading ? "Model: loading" : "Model: none available"}
      onPointerDown={(event) => { if (event.button !== 0) return; pressed.current = true; if (open) close(); else show(); }}
      // Pressing a button would take the keyboard back from the menu that has just opened.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => { if (pressed.current) pressed.current = false; else if (open) close(); else show(); }}
      onKeyDown={(event) => { pressed.current = false; if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) { event.preventDefault(); show(); } }}
      title={model}
      className="flex h-9 pointer-coarse:h-10 max-w-full items-center gap-1 rounded-pill px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 aria-expanded:bg-muted aria-expanded:text-foreground sm:max-w-60"
    >
      {/* In a phone's slim message box the name gives its room to the words. */}
      <Cpu className="hidden size-4.5 shrink-0 @max-md/box:group-data-[slim]/box:block" aria-hidden="true" />
      <span className="truncate @max-md/box:group-data-[slim]/box:hidden">{model ?? (loading ? "Loading…" : "No model")}</span>
      <ChevronDown className={`size-3.5 shrink-0 @max-md/box:group-data-[slim]/box:hidden ${open ? "rotate-180" : ""}`} aria-hidden="true" />
    </button>
    {open ? <div tabIndex={-1} ref={menu} className={`absolute left-0 bottom-full z-50 mb-1.5 flex flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg outline-none ${compact ? "max-h-[min(20rem,55dvh)] w-[min(15rem,calc(100vw-3rem))]" : "max-h-[min(24rem,60dvh)] w-[min(18rem,calc(100vw-3rem))]"}`}>
      {status}
      {view === "main" ? <div role="menu" aria-label="Model" className={compact ? "p-1" : "p-1.5"}>
        {featured.map((option, index) => <button
          key={option.id}
          type="button"
          role="menuitemradio"
          aria-checked={option.id === model}
          onClick={() => choose(option.id)}
          onPointerMove={() => setActive(index)}
          className={row(active === index)}
        >
          <span className="min-w-0 truncate font-medium">{option.id}</span>
          {option.id === models[0]?.id ? <span className="shrink-0 rounded-pill bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">Default</span> : null}
          <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
            {option.id === model ? <Check className="size-4 text-accent" aria-hidden="true" /> : <span className="hidden sm:inline">{index + 1}</span>}
          </span>
        </button>)}
        {hasModels ? <>
        {levels.length || hasMore ? <div className="my-1 h-px bg-border" /> : null}
        {levels.length ? <button type="button" role="menuitem" onClick={() => { setView("effort"); setActive(0); }} onPointerMove={() => setActive(featured.length)} className={row(active === featured.length)}>
          <span className="font-medium">Effort</span>
          <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">{effortLabel}<ChevronRight className="size-4" aria-hidden="true" /></span>
        </button> : null}
        {hasMore ? <button type="button" role="menuitem" onClick={() => { setView("more"); setQuery(""); setActive(0); }} onPointerMove={() => setActive(featured.length + (levels.length ? 1 : 0))} className={row(active === featured.length + (levels.length ? 1 : 0))}>
          <span className="font-medium">More models</span>
          <ChevronRight className="ml-auto size-4 text-muted-foreground" aria-hidden="true" />
        </button> : null}
        </> : null}
      </div> : null}
      {view === "effort" ? <>
        {back(`Effort · ${current?.id ?? ""}`)}
        <div role="menu" aria-label="Effort" className={compact ? "p-1" : "p-1.5"}>
          {levels.map((choice, index) => <button
            key={choice.label}
            type="button"
            role="menuitemradio"
            aria-checked={effective === choice.value}
            title={choice.hint}
            onClick={() => chooseLevel(choice.value)}
            onPointerMove={() => setActive(index)}
            className={row(active === index)}
          >
            <span className="shrink-0 font-medium">{choice.label}</span>
            <span className="min-w-0 truncate text-xs text-muted-foreground">{choice.hint}</span>
            {effective === choice.value ? <Check className="ml-auto size-4 shrink-0 text-accent" aria-hidden="true" /> : null}
          </button>)}
        </div>
      </> : null}
      {view === "more" ? <>
        {back("All models")}
        {searchable ? <label className={`flex shrink-0 items-center gap-2 border-b border-border ${compact ? "px-2" : "px-3"}`}>
          <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="sr-only">Search models</span>
          <input
            ref={(node) => { if (node && window.matchMedia("(pointer: fine)").matches) node.focus(); }}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(0); }}
            placeholder="Search models"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={flat[active] ? `${listId}-${flat[active].id}` : undefined}
            className={`min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground ${compact ? "h-8 text-xs" : "h-9 text-base sm:text-sm"}`}
          />
        </label> : null}
        <ScrollArea className="flex-1" viewportProps={{ id: listId, role: "listbox", "aria-label": "Models", tabIndex: searchable ? -1 : 0, className: "p-1", onPointerMove: (event) => { const at = rowAt(event.target); if (at !== null) setActive(at); }, onClick: (event) => { const at = rowAt(event.target); if (at !== null && flat[at]) choose(flat[at].id); } }}>
          {flat.length === 0 ? <p className={`text-center text-muted-foreground ${compact ? "px-2 py-4 text-xs" : "px-3 py-5 text-sm"}`}>No model matches.</p> : null}
          {flat.map((option, index) => <ModelRow key={option.id} option={option} index={index} id={`${listId}-${option.id}`} active={index === active} chosen={option.id === model} compact={compact} />)}
        </ScrollArea>
      </> : null}
    </div> : null}
  </div>;
});
