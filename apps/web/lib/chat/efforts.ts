import type { ChatEffort } from "@tara/sdk";

/** How hard the next message asks the model to think. Nothing saved means Auto: the usual level for the model.
 * Each model offers only the levels the core says it takes (`efforts` in the model list). */
export const EFFORTS: { value: ChatEffort | undefined; label: string; hint: string }[] = [
  { value: undefined, label: "Auto", hint: "The usual level for this model" },
  { value: "none", label: "Off", hint: "Answers at once, without thinking" },
  { value: "minimal", label: "Minimal", hint: "Quick reactions, almost no deliberation" },
  { value: "low", label: "Low", hint: "Fast answers, light reasoning" },
  { value: "medium", label: "Medium", hint: "Balanced thinking for most jobs" },
  { value: "high", label: "High", hint: "Careful reasoning, slower replies" },
  { value: "xhigh", label: "Extra high", hint: "Deep thinking for hard problems" },
  { value: "max", label: "Max", hint: "The hardest reasoning, slowest replies" },
];

/** The level a message to this model carries: the saved choice where the model takes it, else Auto. */
export const effortFor = (effort: ChatEffort | undefined, levels: readonly ChatEffort[] | undefined) =>
  effort && levels?.includes(effort) ? effort : undefined;

/** The levels a model takes, by name, for a card: "Off, Low, High". */
export const effortNames = (levels: readonly ChatEffort[]) =>
  EFFORTS.filter((option) => option.value && levels.includes(option.value)).map((option) => option.label).join(", ");
