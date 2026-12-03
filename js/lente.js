// Lente della mappa: inquadra una porzione di territorio e mostra parole e valori della survey dei cluster che la
// compongono, pesati per la superficie di ciascun cluster sotto la lente.
// Le parole sono riferite a un cluster tramite le sue immagini e valgono per tutte le sue celle: la lente non dice
// «che cosa si dice in questo luogo», ma di quali paesaggi è fatta la porzione inquadrata e che cosa se ne dice.
// - Mappa: fuori dalla lente la carta è attenuata; l'anello attorno alla lente è la composizione per cluster.
//   Vista «Parole»: parole attorno alla lente. (Gli archi verso le macchie dei cluster con le stesse parole sono stati tolti
//   il 3/12/2026 perché il loro numero dipendeva dalla frammentazione dei cluster: codice e regole per reintrodurli nella
//   nota di progetto «claude/lente-archi.md».)
//   Con una parola scelta (clic su una parola, nel pannello o attorno alla lente), una seconda corona più esterna mostra
//   dove la parola è nominata: come si ripartisce tra i cluster su tutta l'area (non solo sotto la lente).
//   Vista «Valori»: «fiore» con la media pesata dei cinque valori e corda rossa tra i due valori del conflitto più indicato.
// - Pannello della survey: linguetta «Lente» (Parole / Valori), con la classe di portatori di interesse scelta.
// - Gli altri pannelli mostrano il cluster prevalente sotto la lente.
// - Fuori dalla lente, il pulsante «Valori» della mappa: con un clic su una cella si fissa il cluster e sulla cella compare
//   il fiore dei valori di quel cluster (stesso disegno della vista Valori della lente, senza medie pesate).
// Dati: il raster dei cluster già caricato dalla mappa e data/survey.json.
VP.lente = (() => {
  const S = VP.stato;
  const BORDEAUX = "#5e434b", ROSSO = "#b5414b", INCHIOSTRO = "#1f2328";
  const R_MIN = 4, R_MAX = 24, R_PASSO = 2;   // raggio in celle (250 m): da 1 a 6 km
  let attiva = false, dati = null, map, cont, cv, ctx, maniglia;
  let centro = null, raggio = 10, vista = "parole", modo = "chiave", filtro = null;
  let NR, NC, R, prima = null, ris = null, pronto = false;

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num1 = v => VP.lingua.num(v, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const pct = v => `${Math.round(v * 100)}%`;
  const km = celle => num1(celle * 0.25);
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const lum = h => { const [r, g, b] = hex(h).map(v => v / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const col = k => S.clusters.get(k)?.colore || "#999";
  const nome = k => { const c = S.clusters.get(k); return c ? c.titolo || c.nome : `Cluster ${k}`; };
  const etichetta = k => `${VP.pad2(k)} · ${nome(k)}`;   // numero + nome: il solo colore non basta per orientarsi
  const inchiostro = k => lum(col(k)) > 0.5 ? INCHIOSTRO : "#fff";   // testo leggibile sopra il colore del cluster
  // colore del cluster scurito se troppo chiaro: le barre restano leggibili sul fondo chiaro
  const tinta = k => { const c = col(k), t = Math.max(0, (lum(c) - 0.45) / 0.55) * 0.55, a = hex(c), d = hex("#2b2a24");
    return `rgb(${a.map((v, i) => Math.round(v * (1 - t) + d[i] * t)).join(",")})`; };
  const ids = () => [...S.clusters.keys()].sort((a, b) => a - b);
  const tipi = () => modo === "tutto" ? ["chiave", "omissione"] : [modo];
  const ampio = () => !!document.querySelector(".p-graph.espanso") || window.matchMedia("(max-width:700px)").matches;

  // ---- avvio -----------------------------------------------------------------------------------
  function init() {
    const btn = document.getElementById("btn-lente");
    if (!btn) return;
    if (!S.survey) { btn.hidden = true; const bv = document.getElementById("btn-valori"); if (bv) bv.hidden = true; return; }
    btn.onclick = () => (attiva ? esci() : entra());
    VP.bus.on("classe", () => { if (attiva) aggiorna(); else if (fioreFisso) disegnaPresto(); });
    const bv = document.getElementById("btn-valori");
    if (bv) bv.onclick = () => {
      valoriOn = !valoriOn;
      bv.setAttribute("aria-pressed", String(valoriOn));
      bv.title = valoriOn ? VP.t("Nascondi il fiore dei valori") : VP.t("Clic su una cella della mappa per vedere il fiore dei valori del suo cluster");
      if (!valoriOn) togliFiore(); else preparaMappa();
    };
    // il fiore segue il cluster fissato: se la selezione cambia o si sblocca, sparisce
    VP.bus.on("blocco", b => { if (!b) togliFiore(); });
    VP.bus.on("cluster", id => { if (fioreFisso && id !== fioreFisso.k) togliFiore(); });
  }

  // ---- fiore dei valori fuori dalla lente (pulsante «Valori») ------------------------------------------
  let valoriOn = false, fioreFisso = null;
  // chiamato da mappa.js dopo il clic su una cella (fuori dalla lente), quando la selezione è già stata aggiornata
  function clicValori(e, hit) {
    if (!valoriOn || attiva) return;
    if (hit && S.bloccato && S.clusterCorrente === hit.v) { preparaMappa(); fioreFisso = { ll: e.latlng, k: hit.v }; cv.hidden = false; disegnaPresto(); }
    else togliFiore();
  }
  function togliFiore() {
    if (!fioreFisso) return;
    fioreFisso = null;
    if (!attiva && cv) { cv.hidden = true; ctx.clearRect(0, 0, cv.width, cv.height); }
  }
  function datiFiore(k) {
    const D = S.survey, b = D.dati[String(k)]?.[VP.survey.classe()];
    if (!b || b.n < D.n_minimo) return null;
    const valori = D.valori.map((nome, i) => ({ nome, i, media: b.valori[i] }));
    const conflitti = Object.entries(b.conflitti || {}).map(([c, n]) => [c, n / (b.risposte || b.n)]).sort((x, y) => y[1] - x[1]);
    return { valori, conflitti };
  }
  function disegnaFioreFisso() {
    const W = cont.clientWidth, H = cont.clientHeight, dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    cv.style.width = W + "px"; cv.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    if (!fioreFisso) return;
    const P = map.latLngToContainerPoint(fioreFisso.ll), k = fioreFisso.k, d = datiFiore(k), piccola = W < 480;
    // petali che partono a 16 px dal punto cliccato; corda del conflitto come nella lente, tra le basi dei due petali
    if (d) fiore(P, 8, 4, piccola, d.valori, d.conflitti, { rc: 15, Lmax: piccola ? 48 : 66 });
    else testo(VP.t("dati insufficienti per questa classe"), P.x, P.y, 12, -Math.PI / 2, 600, true);
  }
  // celle del raster dei cluster (già letto dalla mappa): 0 = fuori dai cluster
  async function carica() {
    if (dati) return true;
    const g = VP.mappa.raster();
    if (!g) return false;
    NR = g.height; NC = g.width;
    R = new Int16Array(NR * NC);
    for (let r = 0; r < NR; r++) for (let c = 0; c < NC; c++) {
      const v = g.values[0][r][c];
      R[r * NC + c] = v == null || v === g.noDataValue || !S.clusters.has(v) ? 0 : v;
    }
    dati = true;
    return true;
  }
  function preparaMappa() {
    if (pronto) return;
    pronto = true;
    map = VP.mappa.mappa(); cont = map.getContainer();
    cv = document.createElement("canvas"); cv.className = "lx-tela"; cv.setAttribute("aria-hidden", "true");
    ctx = cv.getContext("2d");
    maniglia = document.createElement("div"); maniglia.className = "lx-maniglia"; maniglia.tabIndex = 0;
    maniglia.setAttribute("role", "slider");
    maniglia.setAttribute("aria-label", VP.t("Lente: trascinala per spostarla, oppure usa le frecce"));
    cont.append(cv, maniglia);
    L.DomEvent.disableClickPropagation(maniglia);   // il trascinamento della lente non sposta la mappa; la rotella resta lo zoom
    let presa = null;
    maniglia.addEventListener("pointerdown", ev => {
      ev.preventDefault(); ev.stopPropagation();
      const p = cellaDa(ev); presa = { dr: p.r - centro.r, dc: p.c - centro.c, x: ev.clientX, y: ev.clientY, mosso: false };
      maniglia.setPointerCapture(ev.pointerId); maniglia.classList.add("presa"); maniglia.focus({ preventScroll: true }); VP.tooltip.hide();
    });
    maniglia.addEventListener("pointermove", ev => {
      if (!presa) return;
      if (!presa.mosso && Math.hypot(ev.clientX - presa.x, ev.clientY - presa.y) < 4) return;   // piccolo tremolio: non è un trascinamento
      presa.mosso = true;
      const p = cellaDa(ev); sposta(p.r - presa.dr, p.c - presa.dc);
    });
    const lascia = () => { presa = null; maniglia.classList.remove("presa"); };
    // clic senza trascinamento sul bordo della lente: se cade su una parola scritta lì, la sceglie
    maniglia.addEventListener("pointerup", ev => {
      const clic = presa && !presa.mosso; lascia();
      if (!clic || vista !== "parole") return;
      const z = parolaIn(map.mouseEventToContainerPoint(ev), 2);   // stesso calcolo della posizione usato da Leaflet
      if (z) scegliParola(z.w);
    });
    maniglia.addEventListener("pointercancel", lascia);
    maniglia.addEventListener("keydown", ev => {
      const p = ev.shiftKey ? 4 : 1, d = { ArrowLeft: [0, -p], ArrowRight: [0, p], ArrowUp: [-p, 0], ArrowDown: [p, 0] }[ev.key];
      if (!d) return;
      ev.preventDefault(); ev.stopPropagation(); sposta(centro.r + d[0], centro.c + d[1]);
    });
    map.on("move zoom viewreset resize", disegnaPresto);
    map.on("zoomanim", () => { cv.style.opacity = 0; });
    map.on("zoomend", () => { cv.style.opacity = ""; disegnaPresto(); });
    map.on("mousemove", sopraMappa);
    map.on("mouseout", () => { if (attiva) { VP.tooltip.hide(); cont.classList.remove("lx-su-parola"); } });
    new ResizeObserver(disegnaPresto).observe(cont);
  }
  function cellaDa(ev) {
    const b = cont.getBoundingClientRect();
    return VP.mappa.cellaDaLatLng(map.containerPointToLatLng([ev.clientX - b.left, ev.clientY - b.top]));
  }

  // ---- entrata e uscita --------------------------------------------------------------------------
  async function entra(st) {
    if (attiva) return;
    if (!(await carica())) return;
    preparaMappa();
    togliFiore();
    prima = { cluster: S.clusterCorrente, bloccato: S.bloccato };
    if (st) { raggio = st.raggio ?? raggio; vista = st.vista ?? vista; modo = st.modo ?? modo; }
    if (st && st.r != null) centro = { r: st.r, c: st.c };
    else {   // al centro della vista, se cade nell'area dei cluster; altrimenti al centro dell'area
      const p = VP.mappa.cellaDaLatLng(map.getCenter());
      centro = p.r > 0 && p.r < NR && p.c > 0 && p.c < NC && R[Math.floor(p.r) * NC + Math.floor(p.c)] ? p : { r: NR / 2, c: NC / 2 };
    }
    attiva = true; filtro = null; S.bloccato = false;
    document.body.classList.add("lente-on");
    document.getElementById("scheda").classList.add("lente");
    const btn = document.getElementById("btn-lente");
    btn.setAttribute("aria-pressed", "true"); btn.title = VP.t("Esci dalla lente (Esc)");
    cv.hidden = maniglia.hidden = false;
    mostraStriscia();
    VP.bus.emit("lente", true);
    aggiorna(true);
  }
  function esci() {
    if (!attiva) return;
    attiva = false; filtro = null; clearTimeout(tPrev); VP.tooltip.hide(); cont.classList.remove("lx-su-parola");
    document.body.classList.remove("lente-on");
    document.getElementById("scheda").classList.remove("lente");
    const btn = document.getElementById("btn-lente");
    btn.setAttribute("aria-pressed", "false"); btn.title = VP.t("Inquadra una porzione di territorio con la lente");
    cv.hidden = maniglia.hidden = true;
    mostraStriscia();
    const sw = document.getElementById("sch-sw"); sw.style.background = "";
    document.querySelector(".sch-label").textContent = VP.t("Descrizione generale");
    VP.bus.emit("lente", false);
    // si torna alla selezione di prima: cluster fissato oppure vista d'insieme
    VP.bus.emit("deseleziona");
    if (prima && prima.bloccato && prima.cluster != null) VP.bus.emit("blocca", prima.cluster);
    VP.immagini.didascalia?.();
  }
  function sposta(r, c) {
    centro = { r: Math.max(0, Math.min(NR, r)), c: Math.max(0, Math.min(NC, c)) };
    aggiorna();
  }
  function spostaA(latlng) { const p = VP.mappa.cellaDaLatLng(latlng); sposta(p.r, p.c); }

  // ---- calcolo -----------------------------------------------------------------------------------
  function sottoLente() {
    const cnt = new Map(); let tot = 0;
    for (let r = Math.max(0, Math.floor(centro.r - raggio)); r <= Math.min(NR - 1, Math.ceil(centro.r + raggio)); r++)
      for (let c = Math.max(0, Math.floor(centro.c - raggio)); c <= Math.min(NC - 1, Math.ceil(centro.c + raggio)); c++) {
        if ((r + 0.5 - centro.r) ** 2 + (c + 0.5 - centro.c) ** 2 > raggio * raggio) continue;
        const k = R[r * NC + c]; if (k) { cnt.set(k, (cnt.get(k) || 0) + 1); tot++; }
      }
    return { cnt, tot };
  }
  function calcola() {
    const D = S.survey, cl = VP.survey.classe(), { cnt, tot } = sottoLente();
    const blocco = k => { const b = D.dati[String(k)]?.[cl]; return b && b.n >= D.n_minimo ? b : null; };
    const B = new Map(ids().map(k => [k, blocco(k)]));
    const voc = {};
    for (const t of ["chiave", "omissione"]) voc[t] = new Map(ids().map(k => [k, new Map((B.get(k)?.termini || []).filter(x => x.tipo === t).map(x => [x.t, x.q]))]));
    const comp = [...cnt.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ k, q: n / tot }));
    const validi = comp.filter(x => B.get(x.k)), totV = d3.sum(validi, x => x.q);
    const qv = new Map(validi.map(x => [x.k, x.q / totV]));   // quote rinormalizzate sui cluster con dati sufficienti
    const insuff = comp.filter(x => !B.get(x.k));
    // parole: peso = Σ quota del cluster × quota delle sue risposte che associano la voce alle sue immagini
    const pesi = t => {
      const out = new Map();
      for (const [k, f] of qv) for (const [w, q] of voc[t].get(k)) {
        const e = out.get(w) || { w, t, tot: 0, parti: new Map() };
        e.tot += f * q; e.parti.set(k, (e.parti.get(k) || 0) + f * q); out.set(w, e);
      }
      return [...out.values()].filter(e => e.tot >= 0.01).sort((a, b) => b.tot - a.tot);
    };
    const P = { chiave: pesi("chiave"), omissione: pesi("omissione") };
    // legami tra cluster: voci in comune (dello stesso tipo, con il filtro), media delle due quote
    const legami = (a, b) => { let s = 0, n = 0;
      for (const t of tipi()) for (const [w, q] of voc[t].get(a)) { if (filtro && w !== filtro) continue; const m = voc[t].get(b).get(w); if (m != null) { s += (q + m) / 2; n++; } }
      return { s, n }; };
    const I = new Map(), comuni = new Map(), sotto = new Set();
    for (const t of tipi()) for (const [k] of qv) for (const w of voc[t].get(k).keys()) if (!filtro || w === filtro) sotto.add(t + "|" + w);
    for (const b of ids()) {
      if (!B.get(b)) continue;
      let s = 0; for (const [a, f] of qv) s += f * legami(a, b).s;
      if (s > 0) {
        I.set(b, s);
        let n = 0; for (const t of tipi()) for (const w of voc[t].get(b).keys()) if (sotto.has(t + "|" + w)) n++;
        comuni.set(b, n);
      }
    }
    // valori: media pesata per la superficie; conflitti: quota pesata delle risposte che indicano la coppia
    const valori = D.valori.map((v, i) => ({ nome: v, i, media: d3.sum([...qv], ([k, f]) => f * B.get(k).valori[i]),
      cluster: [...qv.keys()].map(k => ({ k, v: B.get(k).valori[i] })) }));
    const conf = new Map();
    for (const [k, f] of qv) { const b = B.get(k); for (const [c, n] of Object.entries(b.conflitti || {})) conf.set(c, (conf.get(c) || 0) + f * n / (b.risposte || b.n)); }
    const conflitti = [...conf.entries()].sort((a, b) => b[1] - a[1]);
    return { voc, senzaDati: ids().filter(k => !B.get(k)), cnt, tot, comp, validi, insuff, P, I, Imax: Math.max(0, ...I.values()), comuni, valori: qv.size ? valori : [], conflitti,
             prevalente: comp.length ? comp[0] : null };
  }

  // ---- aggiornamento -----------------------------------------------------------------------------
  let rafM = 0, rafP = 0, tPrev = null;
  function disegnaPresto() { if ((attiva || fioreFisso) && !rafM) rafM = requestAnimationFrame(() => { rafM = 0; disegnaMappa(); }); }
  // ricalcola; se la parola scelta non è più tra le parole dei paesaggi sotto la lente (lente spostata, raggio o classe
  // cambiati) la selezione si toglie da sola: la seconda corona si spegne e tornano tutte le parole
  function ricalcola() {
    ris = calcola();
    if (filtro && !tipi().some(t => ris.P[t].some(e => e.w === filtro))) { filtro = null; ris = calcola(); }
  }
  function aggiorna(subito) {
    if (!attiva) return;
    ricalcola();
    disegnaPresto(); scheda(); VP.immagini.didascalia?.();
    if (!rafP) rafP = requestAnimationFrame(() => { rafP = 0; VP.survey.ridisegna(); });
    // gli altri pannelli seguono il cluster prevalente (con un breve ritardo durante il trascinamento)
    clearTimeout(tPrev);
    const k = ris.prevalente?.k ?? null;
    tPrev = setTimeout(() => {
      if (!attiva) return;
      if (k == null) { if (S.clusterCorrente != null) { S.clusterCorrente = null; scheda(); VP.bus.emit("cluster", null); } }
      else VP.bus.emit("seleziona", k);
    }, subito ? 0 : 220);
  }

  // ---- disegno sulla mappa -----------------------------------------------------------------------
  const pt = (r, c) => map.latLngToContainerPoint(VP.mappa.latLngDaCella(r, c));
  function disegnaMappa() {
    if (!attiva) { if (fioreFisso) disegnaFioreFisso(); return; }
    if (!ris) return;
    const W = cont.clientWidth, H = cont.clientHeight, dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    cv.style.width = W + "px"; cv.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const P = pt(centro.r, centro.c), Q = pt(centro.r, centro.c + raggio), pr = Math.hypot(Q.x - P.x, Q.y - P.y);
    const lw = Math.max(13, pr * 0.14), piccola = W < 480;
    Object.assign(maniglia.style, { left: P.x - pr - lw + "px", top: P.y - pr - lw + "px", width: 2 * (pr + lw) + "px", height: 2 * (pr + lw) + "px" });
    // fuori dalla lente la carta è attenuata
    ctx.fillStyle = "rgba(244,243,239,0.58)";
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.arc(P.x, P.y, pr, 0, Math.PI * 2, true); ctx.fill("evenodd");
    // anello della composizione (tutti i cluster sotto la lente, anche con dati insufficienti)
    let a0 = -Math.PI / 2;
    ctx.lineCap = "butt";
    for (const { k, q } of [...ris.comp].sort((a, b) => a.k - b.k)) {
      const da = q * Math.PI * 2, ra = pr + lw / 2 + 1; ctx.strokeStyle = col(k); ctx.lineWidth = lw;
      ctx.beginPath(); ctx.arc(P.x, P.y, ra, a0, a0 + da); ctx.stroke();
      if (da * ra > 20) {   // numero del cluster dentro l'anello
        const am = a0 + da / 2;
        ctx.font = `700 ${Math.min(11, lw - 3)}px Inter, system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillStyle = inchiostro(k); ctx.fillText(VP.pad2(k), P.x + Math.cos(am) * ra, P.y + Math.sin(am) * ra + 0.5);
      }
      a0 += da;
    }
    ctx.strokeStyle = BORDEAUX; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(P.x, P.y, pr, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(P.x, P.y, pr + lw + 2, 0, Math.PI * 2); ctx.stroke();
    zone = []; corona = null;
    if (vista === "parole") etichetteParole(P, coronaEsterna(P, pr + lw + 2) || pr + lw, piccola); else fiore(P, pr, lw, piccola);
  }
  function testo(s, x, y, fs, ang, peso = 600, corsivo = false) {
    ctx.font = `${corsivo ? "italic " : ""}${peso} ${fs}px Inter, system-ui, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.textAlign = Math.abs(Math.cos(ang)) < 0.25 ? "center" : Math.cos(ang) > 0 ? "left" : "right";
    ctx.lineJoin = "round"; ctx.lineWidth = 4; ctx.strokeStyle = "rgba(255,255,255,.93)"; ctx.strokeText(s, x, y);
    ctx.fillStyle = INCHIOSTRO; ctx.fillText(s, x, y);
  }
  function voci() {
    let V = tipi().flatMap(t => ris.P[t]).sort((a, b) => b.tot - a.tot);
    if (filtro) V = V.filter(e => e.w === filtro);
    return V;
  }
  // corona esterna (solo con una parola scelta): dove è nominata la parola, su tutta l'area. Per ogni cluster la quota
  // delle sue risposte che associa la parola alle sue immagini (q), rapportata alla somma sui cluster: ogni cluster ha
  // gli stessi rispondenti, quindi è la ripartizione delle citazioni. Stesso ordine e stesso inizio (ore 12) della corona interna.
  let zone = [], corona = null;
  function ripartizione() {
    if (!filtro || !ris) return null;
    const t = tipi().find(t => ids().some(k => ris.voc[t].get(k).has(filtro))); if (!t) return null;
    const q = ids().map(k => [k, ris.voc[t].get(k).get(filtro) || 0]).filter(x => x[1] > 0), tot = d3.sum(q, x => x[1]);
    return tot ? q.map(([k, v]) => ({ k, q: v / tot })) : null;
  }
  function coronaEsterna(P, r0) {
    const parti = ripartizione(); if (!parti) return null;
    const w2 = 11, ra = r0 + 7 + w2 / 2;
    let a0 = -Math.PI / 2;
    corona = { x: P.x, y: P.y, r1: ra - w2 / 2, r2: ra + w2 / 2, parti: [] };
    ctx.lineCap = "butt";
    for (const { k, q } of parti) {
      const da = q * Math.PI * 2;
      ctx.strokeStyle = col(k); ctx.lineWidth = w2;
      ctx.beginPath(); ctx.arc(P.x, P.y, ra, a0 + (parti.length > 1 ? 0.012 : 0), a0 + da - (parti.length > 1 ? 0.012 : 0)); ctx.stroke();
      if (da * ra > 22) {
        const am = a0 + da / 2;
        ctx.font = "700 9.5px Inter, system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillStyle = inchiostro(k); ctx.fillText(VP.pad2(k), P.x + Math.cos(am) * ra, P.y + Math.sin(am) * ra + 0.5);
      }
      corona.parti.push({ k, q, a0, a1: a0 + da });
      a0 += da;
    }
    ctx.strokeStyle = "rgba(94,67,75,.6)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(P.x, P.y, ra + w2 / 2 + 1.5, 0, Math.PI * 2); ctx.stroke();
    return ra + w2 / 2 + 2;
  }
  // clic e passaggio del mouse sulla mappa con la lente accesa (chiamati da mappa.js e dal gestore qui sotto)
  // m = tolleranza in pixel (il clic ha coordinate con decimali, il passaggio del mouse intere)
  function parolaIn(p, m = 0) { return zone.find(z => p.x >= z.x0 - m && p.x <= z.x1 + m && p.y >= z.y0 - m && p.y <= z.y1 + m); }
  function clicMappa(e) {
    const z = vista === "parole" && parolaIn(e.containerPoint, 2);
    if (z) scegliParola(z.w); else spostaA(e.latlng);
  }
  function scegliParola(w) { filtro = filtro === w ? null : w; aggiorna(); }
  function sopraMappa(e) {
    if (!attiva) return;
    if (!ris || maniglia.classList.contains("presa")) return;
    const p = e.containerPoint, z = vista === "parole" && parolaIn(p);
    cont.classList.toggle("lx-su-parola", !!z);
    if (z) { VP.tooltip.show(filtro === z.w ? VP.t("Clic per tornare a tutte le parole") : VP.t("Clic per vedere dove è nominata «{w}»", { w: esc(z.w) }), e.originalEvent.clientX, e.originalEvent.clientY); return; }
    if (corona) {
      const dx = p.x - corona.x, dy = p.y - corona.y, d = Math.hypot(dx, dy);
      if (d >= corona.r1 - 1 && d <= corona.r2 + 1) {
        let a = Math.atan2(dy, dx); if (a < -Math.PI / 2) a += Math.PI * 2;
        const s = corona.parti.find(x => a >= x.a0 && a < x.a1);
        if (s) { VP.tooltip.show(`<b>${esc(etichetta(s.k))}</b><br>${VP.t("{p} delle citazioni di «{w}»", { p: pct(s.q), w: esc(filtro) })}`, e.originalEvent.clientX, e.originalEvent.clientY); return; }
      }
    }
    VP.tooltip.hide();
  }

  function etichetteParole(P, rr, piccola) {
    const V = voci().slice(0, filtro ? 1 : piccola ? 5 : 8);
    if (!V.length) return;
    const pmax = V[0].tot;
    V.forEach((e, i) => {
      const ang = -Math.PI / 2 + i / V.length * Math.PI * 2, d = rr + 10;
      const fs = (piccola ? 10.5 : 11) + (piccola ? 5 : 8) * Math.sqrt(e.tot / pmax);
      const x = P.x + Math.cos(ang) * d, y = P.y + Math.sin(ang) * d;
      testo(e.w, x, y, fs, ang, e.tot / pmax > 0.6 ? 700 : 600, e.t === "omissione");
      const lw = ctx.measureText(e.w).width, x0 = ctx.textAlign === "left" ? x : ctx.textAlign === "right" ? x - lw : x - lw / 2;
      zone.push({ w: e.w, x0: x0 - 4, x1: x0 + lw + 4, y0: y - fs / 2 - 4, y1: y + fs / 2 + 4 });   // area cliccabile della parola
    });
  }
  // «fiore della media»: un petalo per valore, lunghezza = media pesata (1–5); corda = conflitto più indicato
  function fiore(P, pr, lw, piccola, V = ris.valori, conflitti = ris.conflitti, opz = {}) {
    if (!V.length) return;
    const n = V.length, base = pr + lw + 4, Lmax = opz.Lmax ?? Math.min(piccola ? 60 : 92, Math.max(40, pr * 1.6)), C = VP.survey.COLORI;
    const angolo = i => -Math.PI / 2 + i / n * Math.PI * 2, half = Math.PI / n * 0.55;
    V.forEach((v, i) => {
      const a = angolo(i), len = 8 + (v.media - 1) / 4 * Lmax;
      const x0 = P.x + Math.cos(a) * base, y0 = P.y + Math.sin(a) * base, xt = P.x + Math.cos(a) * (base + len), yt = P.y + Math.sin(a) * (base + len);
      const c1 = [P.x + Math.cos(a - half) * (base + len * 0.6), P.y + Math.sin(a - half) * (base + len * 0.6)];
      const c2 = [P.x + Math.cos(a + half) * (base + len * 0.6), P.y + Math.sin(a + half) * (base + len * 0.6)];
      ctx.fillStyle = C[v.i]; ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(c1[0], c1[1], xt, yt); ctx.quadraticCurveTo(c2[0], c2[1], x0, y0); ctx.fill();
      ctx.globalAlpha = 1;
      const d = base + len + 10;
      testo(`${v.nome} ${num1(v.media)}`, P.x + Math.cos(a) * d, P.y + Math.sin(a) * d, piccola ? 11 : 12, a, 650);
    });
    const top = conflitti[0]; if (!top) return;
    const [va, vb] = top[0].split("|"), ia = S.survey.valori.indexOf(va), ib = S.survey.valori.indexOf(vb);
    if (ia < 0 || ib < 0) return;
    const rc = opz.rc ?? pr * 0.82, pa = [P.x + Math.cos(angolo(ia)) * rc, P.y + Math.sin(angolo(ia)) * rc], pb = [P.x + Math.cos(angolo(ib)) * rc, P.y + Math.sin(angolo(ib)) * rc];
    ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.lineCap = "round"; ctx.lineWidth = 4 + 8 * top[1];
    ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.quadraticCurveTo(P.x, P.y, pb[0], pb[1]); ctx.stroke();
    ctx.strokeStyle = ROSSO; ctx.lineWidth = 2 + 8 * top[1];
    ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.quadraticCurveTo(P.x, P.y, pb[0], pb[1]); ctx.stroke();
  }

  // ---- scheda in alto ----------------------------------------------------------------------------
  function scheda() {
    if (!attiva || !ris) return;
    document.getElementById("sch-nome").textContent = VP.t("Sotto la lente");
    document.getElementById("sch-nome").title = "";
    const area = VP.mappa.areaCella();
    document.getElementById("sch-meta").textContent = [VP.t("raggio {r} km", { r: km(raggio) }), VP.t("{n} celle", { n: VP.lingua.num(ris.tot) }),
      area ? `${num1(ris.tot * area / 1e6)} km²` : ""].filter(Boolean).join(" · ");
    document.getElementById("sch-fisso").hidden = true;
    document.getElementById("sch-toggle").hidden = true;
    document.querySelector(".sch-label").textContent = VP.t("Composizione della porzione inquadrata");
    let a = 0;
    const sw = document.getElementById("sch-sw");
    sw.title = ris.comp.map(({ k, q }) => `${etichetta(k)}: ${pct(q)}`).join("\n");
    sw.style.background = ris.comp.length
      ? `conic-gradient(${ris.comp.map(({ k, q }) => { const s = `${col(k)} ${a * 360}deg ${(a + q) * 360}deg`; a += q; return s; }).join(",")})` : "#ddd";
    document.getElementById("sch-body").innerHTML = ris.comp.length
      ? ris.comp.map(({ k, q }) => `<span class="lx-sch" title="${esc(etichetta(k))}: ${pct(q)}"><i style="background:${col(k)}"></i><b>${pct(q)}</b> ${esc(etichetta(k))}</span>`).join(" ")
      : `<p class="muted">${VP.t("La lente è fuori dall'area dei cluster: trascinala sulla mappa.")}</p>`;
    document.getElementById("hint-top").textContent = VP.t("Trascina la lente · rotella per lo zoom · Esc per uscire dalla lente");
    document.documentElement.style.setProperty("--cur", BORDEAUX);
  }
  function didascalia() {
    if (!attiva || !ris || !ris.prevalente) return null;
    return VP.t("cluster prevalente sotto la lente ({p}): {nome}", { p: pct(ris.prevalente.q), nome: etichetta(ris.prevalente.k) });
  }

  // ---- linguetta «Lente» nel pannello della survey ----------------------------------------------------
  const sw = k => `<i class="lx-sw" style="background:${col(k)}"></i>`;
  function composizione() {
    return `<div class="lx-comp" role="img" aria-label="${esc(ris.comp.map(({ k, q }) => `${etichetta(k)} ${pct(q)}`).join(", "))}">` +
      ris.comp.map(({ k, q }) => `<i style="width:${q * 100}%;background:${col(k)};color:${inchiostro(k)}" title="${esc(etichetta(k))}: ${pct(q)}">${VP.pad2(k)}</i>`).join("") + `</div>` +
      `<p class="lx-cap">${VP.t("Composizione della porzione inquadrata ({n} celle)", { n: VP.lingua.num(ris.tot) })}</p>` +
      (ris.insuff.length ? `<p class="lx-cap lx-insuff">${VP.t("Dati insufficienti per questa classe (esclusi dal calcolo): {c}.", { c: ris.insuff.map(x => esc(etichetta(x.k))).join(", ") })}</p>` : "");
  }
  function righeParole(V, scala) {
    return V.map(e => {
      const parti = [...e.parti.entries()].sort((a, b) => a[0] - b[0]);
      const tip = `${e.w} · ${pct(e.tot)}\n` + parti.map(([k, v]) => `${etichetta(k)}: ${pct(v)}`).join("\n");
      return `<div class="lx-riga${e.t === "omissione" ? " om" : ""}${filtro === e.w ? " sel" : ""}" data-w="${esc(e.w)}" role="button" tabindex="0" aria-pressed="${filtro === e.w}" title="${esc(tip)}">` +
        `<span class="lx-w">${esc(e.w)}</span><span class="lx-b" style="width:${(e.tot / scala * 100).toFixed(1)}%">` +
        parti.map(([k, v]) => `<i style="width:${(v / e.tot * 100).toFixed(2)}%;background:${col(k)};color:${inchiostro(k)}">${VP.pad2(k)}</i>`).join("") +
        `</span><span class="lx-v">${pct(e.tot)}</span></div>`;
    }).join("");
  }
  function corpoParole(gr) {
    let h = "";
    if (filtro) {
      const R = ripartizione() || [];
      h = `<div class="lx-chip"><span>${VP.t("Solo «{w}»", { w: esc(filtro) })}</span><button type="button" class="lx-chip-x" aria-label="${VP.t("Mostra tutte le voci")}">×</button></div>` +
        `<p class="lx-cap lx-dove">${VP.t("Corona esterna: dove è nominata «{w}» (tutta l'area)", { w: esc(filtro) })} · ` +
        R.map(({ k, q }) => `<span class="lx-dove-k" title="${esc(etichetta(k))}">${sw(k)}${VP.pad2(k)} ${pct(q)}</span>`).join(" ") +
        (ris.senzaDati.length ? `<br>${VP.t("Senza dati sufficienti per questa classe: {c}.", { c: ris.senzaDati.map(VP.pad2).join(", ") })}` : "") + `</p>`;
    }
    const sezione = (tit, V, n) => {
      const scala = V.length ? V[0].tot : 1;
      return `<div class="lx-h">${tit}</div>` + (V.length ? righeParole(V.slice(0, n), scala) : `<p class="lx-cap">${VP.t("Nessuna voce sopra la soglia.")}</p>`);
    };
    if (!gr) {
      const tit = { chiave: VP.t("Parole dei paesaggi"), omissione: VP.t("Omissioni dei paesaggi"), tutto: VP.t("Parole e omissioni dei paesaggi") }[modo];
      h += sezione(tit, voci(), 8);
    } else {
      if (modo !== "omissione") h += sezione(VP.t("Parole dei paesaggi"), ris.P.chiave, 40);
      if (modo !== "chiave") h += sezione(VP.t("Omissioni dei paesaggi"), ris.P.omissione, 40);
    }
    h += `<p class="lx-cap">${gr ? VP.t("% = quota delle risposte che associano la voce alle immagini del cluster, media pesata sulla porzione inquadrata; i colori della barra sono il contributo di ciascun cluster. Clic su una voce (qui o sulla mappa) per vedere dove è nominata: corona esterna attorno alla lente; vale anche per «Cluster con le stesse parole».")
      : VP.t("% delle risposte, media pesata · colori = contributo dei cluster · clic su una voce, anche sulla mappa, per vedere dove è nominata")}</p>`;
    if (gr) {
      const C = [...ris.I.entries()].sort((a, b) => b[1] - a[1]);
      h += `<div class="lx-h">${VP.t("Cluster con le stesse parole")}</div>` + (C.length
        ? C.map(([k, I]) => `<div class="lx-riga2"><span class="lx-n" title="${esc(etichetta(k))}">${sw(k)}<span>${esc(etichetta(k))}</span></span><span class="lx-b"><i style="width:${(I / ris.Imax * 100).toFixed(1)}%;background:${tinta(k)}"></i></span>` +
            `<span class="lx-v">${VP.t(ris.comuni.get(k) === 1 ? "{n} voce" : "{n} voci", { n: ris.comuni.get(k) })}</span></div>`).join("") +
          `<p class="lx-cap">${VP.t("Barra = intensità del legame con i cluster sotto la lente; numero = voci in comune.")}</p>`
        : `<p class="lx-cap">${VP.t("Nessuna voce in comune con altri cluster.")}</p>`);
    } else if (window.matchMedia("(min-width:701px)").matches)
      h += `<button type="button" class="lx-altro">${VP.t("Elenco completo, omissioni e cluster con le stesse parole")} ⤢</button>`;
    return h;
  }
  function corpoValori() {
    const C = VP.survey.COLORI;
    let h = `<div class="lx-h">${VP.t("Peso dei valori (1–5), media pesata per la superficie")}</div>`;
    h += ris.valori.map(v => `<div class="lx-vriga"><span class="lx-vn" style="color:${C[v.i]}">${esc(v.nome)}</span><span class="lx-scala">` +
      v.cluster.map(({ k, v: x }) => `<i style="left:${(x - 1) / 4 * 100}%;background:${col(k)}" title="${esc(etichetta(k))}: ${num1(x)}"></i>`).join("") +
      `<b style="left:${(v.media - 1) / 4 * 100}%" title="${VP.t("porzione inquadrata")} · ${num1(v.media)}"></b></span><span class="lx-v">${num1(v.media)}</span></div>`).join("");
    h += `<p class="lx-cap">${VP.t("trattino = porzione inquadrata · punti = cluster sotto la lente")}</p>`;
    const top = ris.conflitti[0];
    if (top) h += `<div class="lx-h">${VP.t("Conflitto più indicato")}</div><p class="lx-conf"><i></i>${esc(top[0].replace("|", " – "))}: ` +
      `${VP.t("{p} delle risposte (media pesata)", { p: pct(top[1]) })}</p>`;
    return h;
  }
  // Striscia dei comandi sotto l'intestazione della mappa (solo a lente accesa): vista, voci, raggio.
  // Si ridisegna solo quando cambiano vista o voci, così il cursore del raggio non viene ricreato mentre lo si trascina.
  function striscia() {
    const el = document.getElementById("lx-striscia"); if (!el) return;
    el.hidden = !attiva;
    if (!attiva) { el.innerHTML = ""; return; }
    el.innerHTML = `<div class="lx-barra">
        <div class="lx-seg" role="group" aria-label="${VP.t("Vista della lente")}">${[["parole", VP.t("Parole")], ["valori", VP.t("Valori")]].map(([v, n]) =>
          `<button type="button" data-vl="${v}" aria-pressed="${vista === v}" class="${vista === v ? "on" : ""}">${n}</button>`).join("")}</div>
        ${vista === "parole" ? `<select class="lx-sel" aria-label="${VP.t("Voci da mostrare")}">${[["chiave", VP.t("Parole chiave")], ["omissione", VP.t("Omissioni")], ["tutto", VP.t("Tutto")]].map(([v, n]) =>
          `<option value="${v}"${modo === v ? " selected" : ""}>${n}</option>`).join("")}</select>` : ""}
        <label class="lx-raggio"><span>${VP.t("Raggio")}</span> <input type="range" min="${R_MIN}" max="${R_MAX}" step="${R_PASSO}" value="${raggio}"> <output>${km(raggio)} km</output></label>
      </div>`;
    el.querySelectorAll(".lx-seg button").forEach(b => b.onclick = () => { if (vista === b.dataset.vl) return; vista = b.dataset.vl; filtro = null; striscia(); aggiorna(); });
    const sel = el.querySelector(".lx-sel"); if (sel) sel.onchange = () => { modo = sel.value; filtro = null; aggiorna(); };
    const rg = el.querySelector(".lx-raggio input"), out = el.querySelector(".lx-raggio output");
    rg.oninput = () => { raggio = +rg.value; out.textContent = `${km(raggio)} km`; ricalcola(); disegnaPresto(); scheda(); };
    rg.onchange = () => aggiorna();
  }
  // mostrare o nascondere la striscia cambia l'altezza della mappa: Leaflet deve ricalcolarla
  function mostraStriscia() { striscia(); map.invalidateSize({ animate: false }); disegnaPresto(); }

  function pannello(el) {
    if (!attiva || !ris) { el.innerHTML = ""; return; }
    const gr = ampio();
    el.innerHTML = `<div class="lx"><div class="lx-corpo">${ris.validi.length ? composizione() + (vista === "parole" ? corpoParole(gr) : corpoValori())
        : composizione() + `<p class="lx-cap">${ris.comp.length ? VP.t("Nessun dato della survey per i cluster sotto la lente con questa classe.") : VP.t("La lente è fuori dall'area dei cluster: trascinala sulla mappa.")}</p>`}</div></div>`;
    const scegli = r => scegliParola(r.dataset.w);
    el.querySelectorAll(".lx-riga").forEach(r => {
      r.onclick = () => scegli(r);
      r.onkeydown = ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); scegli(r); } };
    });
    const x = el.querySelector(".lx-chip-x"); if (x) x.onclick = () => { filtro = null; aggiorna(); };
    const altro = el.querySelector(".lx-altro"); if (altro) altro.onclick = () => VP.espandi?.("p-graph");
    el.querySelectorAll(".lx-comp i, .lx-riga .lx-b i").forEach(i => { if (i.scrollWidth > i.clientWidth + 0.5) i.classList.add("stretto"); });
  }

  const stato = () => attiva ? { r: centro.r, c: centro.c, raggio, vista, modo } : null;
  return { init, entra, esci, spostaA, clicMappa, clicValori, attiva: () => attiva, pannello, scheda, didascalia, stato };
})();
