import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { MARKETING_FONTS, isMarketing } from "./marketing/routes.ts";
import { registerMockConnector } from "./wallet/mockConnector.ts";
import "./styles/tokens.css";
import "./styles/base.css";

registerMockConnector();

// The brand's pages set their headline in faces the game never loads: fetch them with the page, not after its chunk.
if (isMarketing(window.location.pathname)) {
  for (const href of MARKETING_FONTS) {
    const l = document.createElement("link");
    l.rel = "preload";
    l.as = "font";
    l.type = "font/woff2";
    l.crossOrigin = "anonymous";
    l.href = href;
    document.head.append(l);
  }
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
