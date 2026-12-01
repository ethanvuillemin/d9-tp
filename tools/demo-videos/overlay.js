// Surcouche injectée dans chaque page enregistrée : sous-titre, terminal,
// curseur visible, mise en évidence et cartons de titre.
// L'état vit dans window.name, qui survit aux navigations : la surcouche se
// redessine donc toute seule après chaque rechargement de page.
(() => {
  const CSS = `
    #demo-ov, #demo-ov * { box-sizing: border-box; font-family: "Segoe UI", Inter, Arial, sans-serif; }
    #demo-ov { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; }
    #demo-ov .cap { position: absolute; left: 50%; bottom: 28px; transform: translateX(-50%);
      max-width: 1240px; min-width: 520px; padding: 14px 26px 16px; border-radius: 12px;
      background: rgba(12, 14, 20, .92); border: 1px solid rgba(255,255,255,.14);
      box-shadow: 0 10px 40px rgba(0,0,0,.55); color: #fff; text-align: center; transition: opacity .35s; }
    #demo-ov .cap .kick { font-size: 15px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #ff8833; margin-bottom: 4px; }
    #demo-ov .cap .txt { font-size: 25px; line-height: 1.35; font-weight: 500; }
    #demo-ov .cap code, #demo-ov .card code { font-family: Consolas, "Cascadia Mono", monospace; background: rgba(255,255,255,.12); padding: 1px 7px; border-radius: 5px; font-size: .92em; }
    #demo-ov .term { position: absolute; right: 28px; top: 70px; width: 760px; border-radius: 10px; overflow: hidden;
      background: #0c0c0c; border: 1px solid #3a3a3a; box-shadow: 0 14px 50px rgba(0,0,0,.6); transition: opacity .3s; }
    #demo-ov .term .bar { background: #2b2b2b; color: #ccc; font-size: 14px; padding: 7px 14px; }
    #demo-ov .term pre { margin: 0; padding: 14px 16px 16px; color: #e6e6e6; font: 18px/1.45 Consolas, "Cascadia Mono", monospace; white-space: pre-wrap; word-break: break-all; }
    #demo-ov .term pre .p { color: #3b9cff; }
    #demo-ov .term pre .o { color: #b9b9b9; }
    #demo-ov .cur { position: absolute; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%;
      background: rgba(255, 136, 51, .35); border: 2px solid #ff8833; transition: transform .12s; }
    #demo-ov .cur.down { transform: scale(.7); background: rgba(255, 136, 51, .7); }
    #demo-ov .spot { position: absolute; border: 3px solid #ff8833; border-radius: 10px;
      box-shadow: 0 0 0 9999px rgba(0,0,0,.42), 0 0 24px rgba(255,136,51,.8); transition: all .45s ease; }
    #demo-ov .card { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center; align-items: center;
      background: radial-gradient(circle at 30% 20%, #232a3b, #0d0f14 70%); color: #fff; text-align: center; padding: 0 120px; transition: opacity .4s; }
    #demo-ov .card .kick { font-size: 22px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: #ff8833; margin-bottom: 18px; }
    #demo-ov .card h1 { font-size: 58px; line-height: 1.15; margin: 0 0 22px; font-weight: 700; }
    #demo-ov .card p { font-size: 27px; line-height: 1.5; margin: 0; color: #c9d1e3; max-width: 1150px; }
    #demo-ov .steps { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); display: flex; gap: 8px; transition: opacity .3s; }
    #demo-ov .steps span { padding: 6px 16px; border-radius: 999px; font-size: 15px; font-weight: 700; letter-spacing: .04em;
      background: rgba(12,14,20,.85); color: #8d97ad; border: 1px solid rgba(255,255,255,.12); transition: all .4s; }
    #demo-ov .steps span.done { color: #c9d1e3; }
    #demo-ov .steps span.on { background: #ff8833; color: #111; border-color: #ff8833; transform: scale(1.08); }
    #demo-ov .pop { animation: demoPop .45s cubic-bezier(.2,.9,.3,1.2); }
    @keyframes demoPop { from { opacity: 0; transform: translate(-50%, 18px) scale(.96); } to { opacity: 1; transform: translate(-50%, 0) scale(1); } }
    #demo-ov .card.in h1 { animation: demoRise .6s cubic-bezier(.2,.9,.3,1) both; }
    #demo-ov .card.in .kick { animation: demoRise .5s cubic-bezier(.2,.9,.3,1) both; }
    #demo-ov .card.in p { animation: demoRise .7s .15s cubic-bezier(.2,.9,.3,1) both; }
    @keyframes demoRise { from { opacity: 0; transform: translateY(26px); } to { opacity: 1; transform: none; } }
    #demo-ov .hidden { opacity: 0; }
    #demo-ov .gone { display: none; }
  `;

  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  // `texte` entre backticks -> <code>
  const rich = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\n/g, "<br>");

  function readState() {
    try { return JSON.parse(window.name || "{}").demo ?? {}; } catch { return {}; }
  }
  function writeState(state) {
    window.name = JSON.stringify({ demo: state });
  }

  function root() {
    let el = document.getElementById("demo-ov");
    if (el) return el;
    el = document.createElement("div");
    el.id = "demo-ov";
    el.innerHTML = `<style>${CSS}</style>
      <div class="spot gone"></div>
      <div class="term hidden"><div class="bar">PowerShell — D:\\formation\\d9-tp</div><pre></pre></div>
      <div class="steps gone"></div>
      <div class="cap hidden"><div class="kick"></div><div class="txt"></div></div>
      <div class="card gone"><div class="kick"></div><h1></h1><p></p></div>
      <div class="cur" style="left:-50px;top:-50px"></div>`;
    document.documentElement.appendChild(el);
    return el;
  }

  function render(state) {
    const el = root();
    const cap = el.querySelector(".cap");
    cap.classList.toggle("hidden", !state.caption);
    if (state.caption && cap.dataset.t !== state.caption.text) {
      cap.dataset.t = state.caption.text;
      cap.classList.remove("pop"); void cap.offsetWidth; cap.classList.add("pop");
    }
    if (!state.caption) cap.dataset.t = "";
    const steps = el.querySelector(".steps");
    steps.classList.toggle("gone", !state.steps || !!state.card);
    if (state.steps) steps.innerHTML = state.steps.list.map((t, i) =>
      `<span class="${i === state.steps.i ? "on" : i < state.steps.i ? "done" : ""}">${i < state.steps.i ? "✓ " : ""}${esc(t)}</span>`).join("");
    const z = state.zoom;
    if (document.body) {
      document.body.style.transition = "transform .8s cubic-bezier(.4,0,.2,1)";
      document.body.style.transformOrigin = "0 0";
      document.body.style.transform = z ? `translate(${z.tx}px, ${z.ty}px) scale(${z.s})` : "";
    }
    if (state.caption) {
      cap.querySelector(".kick").textContent = state.caption.kicker ?? "";
      cap.querySelector(".kick").classList.toggle("gone", !state.caption.kicker);
      cap.querySelector(".txt").innerHTML = rich(state.caption.text);
    }
    const term = el.querySelector(".term");
    term.classList.toggle("hidden", !state.term);
    if (state.term) term.querySelector("pre").innerHTML = state.term.html;
    const card = el.querySelector(".card");
    card.classList.toggle("gone", !state.card);
    if (state.card && card.dataset.t !== state.card.title) {
      card.dataset.t = state.card.title;
      card.classList.remove("in"); void card.offsetWidth; card.classList.add("in");
    }
    if (!state.card) card.dataset.t = "";
    if (state.card) {
      card.querySelector(".kick").textContent = state.card.kicker ?? "";
      card.querySelector("h1").innerHTML = rich(state.card.title ?? "");
      card.querySelector("p").innerHTML = rich(state.card.sub ?? "");
    }
    const spot = el.querySelector(".spot");
    spot.classList.toggle("gone", !state.spot);
    if (state.spot) Object.assign(spot.style, {
      left: `${state.spot.x}px`, top: `${state.spot.y}px`, width: `${state.spot.w}px`, height: `${state.spot.h}px`,
    });
  }

  window.__demo = {
    set(patch) {
      const state = { ...readState(), ...patch };
      writeState(state);
      render(state);
    },
    termHtml(lines) {
      return lines.map((l) => l.kind === "cmd"
        ? `<span class="p">PS&gt;</span> ${esc(l.text)}`
        : `<span class="o">${esc(l.text)}</span>`).join("\n");
    },
    // Tape une commande caractère par caractère dans le terminal.
    async type(prevLines, cmd, msPerChar) {
      for (let i = 1; i <= cmd.length; i++) {
        const lines = [...prevLines, { kind: "cmd", text: cmd.slice(0, i) }];
        window.__demo.set({ term: { html: window.__demo.termHtml(lines) + '<span style="background:#ddd">&nbsp;</span>' } });
        await new Promise((r) => setTimeout(r, msPerChar));
      }
    },
  };

  const onReady = () => {
    render(readState());
    document.addEventListener("mousemove", (e) => {
      const cur = root().querySelector(".cur");
      cur.style.left = `${e.clientX}px`;
      cur.style.top = `${e.clientY}px`;
    }, true);
    document.addEventListener("mousedown", () => root().querySelector(".cur").classList.add("down"), true);
    document.addEventListener("mouseup", () => root().querySelector(".cur").classList.remove("down"), true);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", onReady);
  else onReady();
})();
