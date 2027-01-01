// The three things the engine does that Discord's own frame may refuse, in a frame with the engine's sandbox.
const tell = (name, value, ok) => parent.postMessage({ probe: name, value, ok }, location.origin);
const on = (id, fn) => { document.getElementById(id).onclick = fn; };
on("confirm", () => {
  const t = performance.now(), yes = confirm("Can you see this question?"), ms = performance.now() - t;
  tell("Question box", ms < 50 ? "blocked (no box shown)" : `shown, answered ${yes ? "OK" : "Cancel"}`, ms >= 50);
});
on("download", () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["NoBinder download test"], { type: "text/plain" }));
  a.download = "nobinder-test.txt"; a.click();
  tell("Download", "asked for: did nobinder-test.txt arrive?", null);
});
on("copy", () => {
  if (!navigator.clipboard) return tell("Copy text", "no clipboard here", false);
  navigator.clipboard.writeText("NoBinder copy test").then(() => tell("Copy text", "works", true), (e) => tell("Copy text", String(e), false));
});
