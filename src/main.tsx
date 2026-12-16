import React from "react";
import ReactDOM from "react-dom/client";
import App, { LandingPage } from "./App";
import "./styles.css";
import "leaflet/dist/leaflet.css";

const routePath = window.location.pathname.replace(/\/+$/, "") || "/";
const basePath = import.meta.env.BASE_URL.replace(/\/+$/, "");
const adminRequested = routePath === `${basePath}/admin` ||
  new URLSearchParams(window.location.search).has("resetToken");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {adminRequested ? <App /> : <LandingPage />}
  </React.StrictMode>,
);

if (import.meta.env.MODE === "production" && import.meta.env.BASE_URL === "/" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js")
      .catch((error: unknown) => console.error("Offline app support could not be registered.", error));
  });
}
