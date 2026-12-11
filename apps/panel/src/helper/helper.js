// The Full Disk Access note (src/main/fda-helper.ts). Plain clicks only; the main process decides.
const $ = (id) => document.getElementById(id);
const STATUS = {
  waiting: "Waiting for the switch…",
  restarting: "It's on. Starting wat again…",
  done: "It's on. Back to your Trash.",
};
$("not-now").addEventListener("click", () => window.fda.notNow());
$("reopen").addEventListener("click", () => {
  $("reopen").disabled = true;
  window.fda.reopen();
});
$("tile").addEventListener("dragstart", (e) => {
  e.preventDefault();
  window.fda.drag();
});
window.fda.onState((s) => {
  document.body.dataset.side = s.side;
  document.body.dataset.status = s.status;
  document.body.dataset.drag = s.draggable ? "yes" : "no";
  $("status").textContent = STATUS[s.status] || "";
  if (s.status !== "waiting") $("reopen").disabled = true;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.fda.notNow();
});
