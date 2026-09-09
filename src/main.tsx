import ReactDOM from "react-dom/client";
import App from "./App";
import { MiniPlayerView } from "./features/MiniPlayerView";
import "./styles/global.css";

// Desktop shell — suppress the browser/WebView native context menu.
document.addEventListener("contextmenu", (e) => e.preventDefault());

const isMiniPlayer = new URLSearchParams(window.location.search).get("mini") === "1";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  isMiniPlayer ? <MiniPlayerView /> : <App />,
);
