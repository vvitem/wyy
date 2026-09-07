import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles/global.css";

// Desktop shell — suppress the browser/WebView native context menu.
document.addEventListener("contextmenu", (e) => e.preventDefault());

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <App />,
);
