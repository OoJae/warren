import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { registerMockConnector } from "./wallet/mockConnector.ts";
import "./styles/tokens.css";
import "./styles/base.css";

registerMockConnector();

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
