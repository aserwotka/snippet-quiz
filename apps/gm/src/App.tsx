import { useEffect, useState } from "react";
import { api, type QuizSet, type QuizSetSummary } from "./api.ts";
import { Editor } from "./Editor.tsx";
import { Home } from "./Home.tsx";
import { Host } from "./host.ts";
import { prepareGame } from "./questions.ts";
import { SessionScreen } from "./SessionScreen.tsx";
import { SessionSetup } from "./SessionSetup.tsx";
import type { SessionPlan } from "./sessions.ts";

type Screen = { at: "home" } | { at: "editor"; id: string; set: QuizSet } | { at: "setup"; sets: QuizSetSummary[]; first: string } | { at: "session"; host: Host };

export function App() {
  const [screen, setScreen] = useState<Screen>({ at: "home" });

  // Read by the window before closing: a running session needs a confirmation.
  useEffect(() => { document.documentElement.dataset.session = screen.at === "session" ? "open" : ""; }, [screen.at]);

  const home = () => setScreen({ at: "home" });
  const edit = async (id: string) => setScreen({ at: "editor", id, set: await api.open(id) });
  const setUp = async (first: string) => setScreen({ at: "setup", sets: await api.list(), first });
  const play = async (plan: SessionPlan) => {
    const host = new Host(plan, await prepareGame(plan.items));
    host.open();
    setScreen({ at: "session", host });
  };

  if (screen.at === "session") return <SessionScreen host={screen.host} onExit={() => void screen.host.close().then(home)} />;
  if (screen.at === "setup") return <SessionSetup sets={screen.sets} first={screen.first} onBack={home} onOpen={play} />;
  if (screen.at === "editor") return <Editor id={screen.id} initial={screen.set} onExit={home} />;
  return <Home onEdit={edit} onPlay={setUp} onResume={play} />;
}
