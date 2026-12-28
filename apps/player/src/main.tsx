import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@snippet-quiz/shared/styles.css";
import "./player.css";
import { App } from "./App.tsx";

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
