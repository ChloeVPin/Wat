import "@wat/library/jitless";
import "./no-devtools";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Gallery } from "./Gallery";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "./demo.css";

const gallery = new URLSearchParams(location.search).has("gallery");
createRoot(document.getElementById("root")!).render(<StrictMode>{gallery ? <Gallery /> : <App />}</StrictMode>);
