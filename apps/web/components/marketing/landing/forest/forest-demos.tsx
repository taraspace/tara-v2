/* eslint-disable @next/next/no-img-element -- the pictures come in two sizes already */
import { type ReactNode } from "react";

import { Buddy } from "@/components/chat/buddy-drawing";
import { type AppId } from "@/lib/orbit/apps";
import { PICTURES } from "./forest-pictures";

/** Drawn examples of the real apps, with made-up content. */
const LEAF = "M20 3C34 11 39 27 20 49C1 27 6 11 20 3Z";
export function Leaf({ app, width = 34 }: { app: string; width?: number }) {
  return <svg className="leaf" data-app={app} width={width} viewBox="0 0 40 52" aria-hidden="true">
    <path d={LEAF} fill="var(--leaf)" />
    <path d="M20 3C34 11 39 27 20 49Z" opacity=".2" />
    <path d="M20 3C12 9 7 18 8 28Q15 17 20 3Z" fill="#fff" opacity=".28" />
    <path d="M20 0V44M20 17l9-5M20 17l-9-5M20 27l11-6M20 27L9 21M20 36l7-5M20 36l-7-5" fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="1.2" strokeLinecap="round" />
  </svg>;
}

const Row = ({ left, right }: { left: string; right: string }) => <div className="line"><span>{left}</span><span>{right}</span></div>;
const Count = ({ days, of }: { days: number; of: string }) => <div><b>{days}</b>days to {of}</div>;
const AutumnPicture = () => <img className="made" src={PICTURES.autumn.wide.small} alt="An autumn forest with early sun" loading="lazy" />;

const WEEK: [string, [string, string, string][]][] = [
  ["Mon", [["Biology", "4 pm", "one"], ["Maths", "6 pm", "two"]]],
  ["Tue", [["Biology", "3 pm", "one"], ["Maths", "5 pm", "two"]]],
  ["Wed", [["Biology", "4 pm", "one"], ["Maths", "6 pm", "two"]]],
  ["Thu", [["Biology exam", "9 am", "exam"]]],
  ["Fri", [["Maths exam", "10 am", "exam"]]],
];

export type HeroApp = { id: AppId; name: string; ask: string; reply: string; screen: ReactNode };
export const HERO: HeroApp[] = [
  { id: "calendar", name: "Calendar", ask: "Plan my exam week. Biology is on Thursday, maths on Friday.", reply: "Done. Six study blocks, all finished before 8 pm.", screen: <div className="week">{WEEK.map(([day, blocks]) => <div key={day}><span>{day}</span>{blocks.map(([title, at, kind]) => <div key={title} data-kind={kind}><b>{title}</b>{at}</div>)}</div>)}</div> },
  { id: "notes", name: "Notes", ask: "Write down what we said about cell division.", reply: "Saved as a note. I added what is left to do.", screen: <><strong>Cell division</strong><p>Warm water speeds it up, up to a point. The table on page 12 has the numbers.</p><Row left="Ask Koko about slide 4" right="To do" /><Row left="Read page 12 again" right="Done" /></> },
  { id: "pictures", name: "Pictures", ask: "Make a cover for my report: a forest in autumn, early sun.", reply: "Here it is. Tell me what to change.", screen: <AutumnPicture /> },
  { id: "messages", name: "Messages", ask: "Say hi to @koko and ask about the exam.", reply: "Sent, after you pressed Send. Koko has already answered.", screen: <><p className="mine">Hi Koko! How did your exam go?</p><p className="theirs">Better than I feared! Library at three?</p><p className="mine">See you there</p></> },
  { id: "code", name: "Code", ask: "Build me a countdown to my exams.", reply: "It works. You can use it now, or open the code.", screen: <><pre>{'let exams = ["Biology", "Maths"]\nfor exam in exams\n  show(exam, days_left(exam))'}</pre><div className="counts"><Count days={4} of="Biology" /><Count days={5} of="Maths" /></div></> },
  { id: "lsi", name: "LSI", ask: "Find a research question about sleep and memory.", reply: "This one is still waiting for an answer.", screen: <><strong>Does sleep after study help you remember it?</strong><Row left="Field" right="Psychology" /><Row left="Findings so far" right="None yet" /><Row left="Next step" right="Research with Tara" /></> },
  { id: "spaces", name: "Spaces", ask: "Put my countdown online so my class can use it.", reply: "It is online, and the link is ready to share.", screen: <><Row left="exam-countdown" right="Online" /><Row left="biology-notes" right="12 files" /><Row left="thesis" right="31 files" /><Row left="class-photos" right="84 files" /></> },
  { id: "gather", name: "Gather", ask: "Open a call about the maths exam.", reply: "The call is open. Three people have joined you.", screen: <div className="faces">{["Koko", "Mimi", "Ada", "You"].map((name) => <div key={name}><i aria-hidden="true" />{name}</div>)}</div> },
];

const Me = ({ children }: { children: ReactNode }) => <p className="said">{children}</p>;
export const DEMOS: { title: string; body: string; scene: ReactNode }[] = [
  { title: "Open it by asking", body: "Say what you want to see. Tara opens the app, on phones too.", scene: <><Me>Open my biology notes</Me><div className="sheet"><span className="name"><Leaf app="notes" width={16} />Notes</span><b>Cell division</b><p>Warm water speeds it up. Check the table on page 12 before Thursday.</p></div></> },
  { title: "Say hi to @koko", body: "Tara writes it. Nothing goes until you press Send.", scene: <><Me>say hi to @koko and ask about the exam</Me><div className="sheet"><span>To Koko</span><p>Hi Koko! How did your exam go?</p><div className="choice"><span>Send</span><span>Don’t send</span></div></div></> },
  { title: "Make a picture", body: "Describe it, then change any part by asking.", scene: <><Me>A forest in autumn, sun coming through</Me><AutumnPicture /></> },
  { title: "Build a small app", body: "Say what you need and use it right away.", scene: <><Me>Make me an exam countdown</Me><div className="counts"><Count days={4} of="Biology" /><Count days={5} of="Maths" /></div></> },
  { title: "Read a PDF together", body: "Open it beside the chat and ask about the page you are on.", scene: <div className="reading"><div className="paper" aria-hidden="true">{[70, 100, 94, 100, 82, 100, 60, 96, 88].map((width, index) => <i key={index} style={{ width: `${width}%` }} />)}</div><div><Me>What does this page prove?</Me><p>That the cells divide faster in warm water, up to a point.</p></div></div> },
  { title: "Let Buddy bring it", body: "One message at a time, answered where you already type.", scene: <div className="brings"><div><p>Mimi asks if you are free on Friday</p><Buddy kind="whale" filter="url(#clay)" className="w-16 shrink-0" /></div><span>Answer Mimi here</span></div> },
];
