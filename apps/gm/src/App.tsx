import { useEffect, useState } from "react";
import { api, type QuizSet } from "./api.ts";
import { Editor } from "./Editor.tsx";
import { Home } from "./Home.tsx";
import { Host } from "./host.ts";
import { prepareGame } from "./questions.ts";
import { SessionScreen } from "./SessionScreen.tsx";

type Screen = { at: "home" } | { at: "editor"; id: string; set: QuizSet } | { at: "session"; host: Host };

export function App() {
  const [screen, setScreen] = useState<Screen>({ at: "home" });

  // Read by the window before closing: a running session needs a confirmation.
  useEffect(() => { document.documentElement.dataset.session = screen.at === "session" ? "open" : ""; }, [screen.at]);

  const home = () => setScreen({ at: "home" });
  const edit = async (id: string) => setScreen({ at: "editor", id, set: await api.open(id) });
  const play = async (id: string) => {
    const host = new Host(await prepareGame(id, await api.open(id)));
    host.open();
    setScreen({ at: "session", host });
  };

  if (screen.at === "session") return <SessionScreen host={screen.host} onExit={() => { screen.host.close(); home(); }} />;
  if (screen.at === "editor") return <Editor id={screen.id} initial={screen.set} onExit={home} />;
  return <Home onEdit={edit} onPlay={play} />;
}
