/** Teams: people, one credit balance, shared notes and the Brain. Signed-in sessions only. */
import type { TaraChatOptions } from "./chat";
import { TaraError, TeamNoteChanged } from "./index";

export type TeamRole = "owner" | "admin" | "member";
/** A team's colour as saved, and as the screens name their tokens. */
export const TEAM_COLOURS = ["orange", "green", "blue", "violet", "pink", "red"] as const;
export type TeamColour = (typeof TEAM_COLOURS)[number];
/** What a session or a notice says about its team. */
export type TeamRef = { id: string; name: string; colour: string };
export type Team = TeamRef & { role: TeamRole; members: number };
export type Person = { id: string; name: string };
export type HandoverKind = "give" | "take";

export type Waiting =
  | { type: "invite"; id: string; team: TeamRef; from: string; expiresAt: string }
  | { type: "handover"; team: TeamRef; kind: HandoverKind; from: string; endsAt: string }
  | { type: "notice"; id: number; team: TeamRef; kind: string; detail: Record<string, unknown>; at: string };

export type TeamsList = { open: boolean; teams: Team[]; waiting: Waiting[]; closed?: TeamRef[] };

export type TeamMember = Person & { image: string | null; role: TeamRole; joinedAt: string };
export type TeamInvite = { id: string; email: string; by?: string; expiresAt: string };
/** `from` is the owner now and `to` the next one, whoever asked. */
export type TeamHandover = { kind: HandoverKind; from: Person; to: Person; endsAt: string; paused: boolean };
export type TeamDetail = TeamRef & { role: TeamRole; me: string; members: TeamMember[]; invites: TeamInvite[]; handover: TeamHandover | null };

/** Money is whole units, 1000 to a dollar. `spent` is this month's. */
export type Spending = { spent: number; limit: number | null };
export type TeamCredit = Spending & { balance: number; mine: Spending; members: (Person & Spending)[]; fellow: Spending };
/** `fellowsEach`: how many Fellows of their own each member may have. `fellowsEvery`: a task runs at most once in this many minutes. */
export type TeamControls = { models: string[] | null; webSearch: boolean; fellows: boolean; fellowsEach: number; fellowsEvery: number };
export type TeamEvent = { id: number; by: string | null; kind: string; detail: Record<string, unknown>; at: string };

export type TeamNoteSummary = { id: string; title: string; preview: string; archived: boolean; updatedAt: string; version: number; by: Person | null; byTara: boolean };
export type TeamNote = { id: string; title: string; markdown: string; archived: boolean; updatedAt: string; version: number; by: Person | null; byTara: boolean };
export type TeamNoteVersion = { version: number; title: string; by: Person | null; byTara: boolean; at: string };

/** "left": no longer in the team, shown while a session of theirs is. */
export type BrainPerson = Person & { image: string | null; role: TeamRole | "left" };
/** Never any message text: a title, a short summary and what the session touched. */
/** `who` is an id in `people`. */
export type BrainSession = { id: string; who: string; title: string; summary: string; updatedAt: string; working: boolean; mine: boolean; touched: string[] };
/** `who` made it; null is the team's shared one. `mine`: this person may open it. */
export type BrainFellow = { id: string; who: string | null; name: string; icon: string; summary: string; on: boolean; working: boolean; mine: boolean; touched: string[] };
export type TeamBrain = { people: BrainPerson[]; sessions: BrainSession[]; fellows: BrainFellow[]; notes: { id: string; title: string }[] };

export function createTaraTeams({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraChatOptions) {
  const base = baseUrl.replace(/\/+$/, "");
  async function json<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    const bearer = await token();
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await send(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { error?: string | { message?: string }; note?: TeamNote } | null;
      const message = (typeof failure?.error === "string" ? failure.error : failure?.error?.message) ?? `Request failed (${response.status})`;
      if (response.status === 409 && failure?.note) throw new TeamNoteChanged(message, failure.note);
      throw new TaraError(response.status, message);
    }
    return (response.status === 204 ? undefined : await response.json()) as T;
  }

  const part = encodeURIComponent;
  const team = (id: string) => `/v1/teams/${part(id)}`;
  const member = (id: string, account: string) => `${team(id)}/members/${part(account)}`;
  const note = (id: string, noteId: string) => `${team(id)}/notes/${part(noteId)}`;

  return {
    list: () => json<TeamsList>("/v1/teams"),
    create: (name: string, colour: TeamColour) => json<Team>("/v1/teams", "POST", { name, colour }),
    read: (id: string) => json<TeamDetail>(team(id)),
    change: (id: string, change: { name?: string; colour?: TeamColour }) => json<void>(team(id), "PATCH", change),
    close: (id: string) => json<void>(`${team(id)}/close`, "POST"),
    reopen: (id: string) => json<void>(`${team(id)}/open`, "POST"),
    /** The answer is the same whether or not the address has an account. No email is sent. */
    invite: (id: string, email: string) => json<TeamInvite>(`${team(id)}/invites`, "POST", { email }),
    cancelInvite: (id: string, invite: string) => json<void>(`${team(id)}/invites/${part(invite)}`, "DELETE"),
    accept: (invite: string) => json<Team>(`/v1/teams/invites/${part(invite)}/accept`, "POST"),
    decline: (invite: string) => json<void>(`/v1/teams/invites/${part(invite)}/decline`, "POST"),
    leave: (id: string) => json<void>(`${team(id)}/leave`, "POST"),
    setRole: (id: string, account: string, role: "admin" | "member") => json<void>(member(id, account), "PATCH", { role }),
    remove: (id: string, account: string) => json<void>(member(id, account), "DELETE"),
    handOver: (id: string, to: string) => json<void>(`${team(id)}/handover`, "POST", { to }),
    takeOver: (id: string) => json<void>(`${team(id)}/takeover`, "POST"),
    answerHandover: (id: string, accept: boolean) => json<void>(`${team(id)}/handover/answer`, "POST", { accept }),
    cancelHandover: (id: string) => json<void>(`${team(id)}/handover`, "DELETE"),
    seen: (ids: number[]) => json<void>("/v1/teams/notices/seen", "POST", { ids }),

    credit: async (id: string): Promise<TeamCredit> => ({ fellow: { spent: 0, limit: null }, ...(await json<Omit<TeamCredit, "fellow"> & Partial<TeamCredit>>(`${team(id)}/credit`)) }),
    /** `key` is chosen by the caller: the same one again moves nothing. */
    addCredit: (id: string, amount: number, key: string) => json<{ balance: number }>(`${team(id)}/credit`, "POST", { amount, key }),
    setLimit: (id: string, limit: number | null) => json<void>(`${team(id)}/limit`, "PUT", { limit }),
    setMemberLimit: (id: string, account: string, limit: number | null) => json<void>(`${member(id, account)}/limit`, "PUT", { limit }),
    /** What the team's shared Fellow may spend by itself. */
    setFellowLimit: (id: string, limit: number | null) => json<void>(`${team(id)}/fellow-limit`, "PUT", { limit }),
    controls: async (id: string): Promise<TeamControls> => ({ fellows: false, fellowsEach: 3, fellowsEvery: 15, ...(await json<Pick<TeamControls, "models" | "webSearch"> & Partial<TeamControls>>(`${team(id)}/controls`)) }),
    saveControls: (id: string, controls: TeamControls) => json<void>(`${team(id)}/controls`, "PUT", controls),
    activity: (id: string, before?: number) => json<{ events: TeamEvent[]; more: boolean }>(`${team(id)}/activity${before === undefined ? "" : `?before=${before}`}`),

    notes: async (id: string, query = "", archived = false) =>
      (await json<{ notes: TeamNoteSummary[] }>(`${team(id)}/notes?q=${part(query)}${archived ? "&archived=true" : ""}`)).notes,
    /** `key` makes a second try save nothing twice. */
    writeNote: (id: string, title: string, markdown: string, key: string) => json<TeamNote>(`${team(id)}/notes`, "POST", { title, markdown, key }),
    note: (id: string, noteId: string) => json<TeamNote>(note(id, noteId)),
    /** `version` is the one the change was made from. Throws `TeamNoteChanged` when the note has moved on. */
    updateNote: (id: string, noteId: string, change: { version: number; title?: string; markdown?: string; archived?: boolean }) =>
      json<TeamNote>(note(id, noteId), "PUT", change),
    versions: async (id: string, noteId: string) => (await json<{ versions: TeamNoteVersion[] }>(`${note(id, noteId)}/versions`)).versions,
    version: (id: string, noteId: string, version: number) => json<TeamNoteVersion & { markdown: string }>(`${note(id, noteId)}/versions/${version}`),
    restoreNote: (id: string, noteId: string, version: number, from: number) => json<TeamNote>(`${note(id, noteId)}/restore`, "POST", { version, from }),

    /** The team's Fellows as this person may see them, and one action on them: the same actions as a person's own. */
    fellows: <T>(id: string) => json<T>(`${team(id)}/fellows`),
    fellow: <T>(id: string, action: string, input: Record<string, unknown>) => json<T>(`${team(id)}/fellows/${part(action)}`, "POST", input),

    // While a deploy switches over, the server before Fellows may still answer, without them.
    brain: async (id: string): Promise<TeamBrain> => ({ fellows: [], ...(await json<Omit<TeamBrain, "fellows"> & Partial<TeamBrain>>(`${team(id)}/brain`)) }),
  };
}

export type TaraTeams = ReturnType<typeof createTaraTeams>;
