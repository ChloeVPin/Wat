import "@wat/library/jitless";
import "./no-devtools";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Gallery } from "./Gallery";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "./demo.css";

const params = new URLSearchParams(location.search);
const gallery = params.has("gallery");
// &still (the visual check) is set before the first render: a drawing decides whether to draw on as
// it renders, so one rendered before an effect set it kept its draw-on styles, and its frozen
// pixels came out a little different from run to run.
if (params.has("still")) document.documentElement.setAttribute("data-still", "");
createRoot(document.getElementById("root")!).render(<StrictMode>{gallery ? <Gallery /> : <App />}</StrictMode>);
