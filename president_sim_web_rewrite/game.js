// Campaign to Commander — Web (Rewrite)
// Notes:
// - Split into files to avoid huge chat messages crashing the ChatGPT iOS app.
// - Uses a small seeded PRNG so each run is reproducible if you supply a seed.
// - Uses deck draws (shuffle bag) to avoid repetitive event ordering.
// - Data is loaded from JSON (primary/general/presidency + VP pool).

/* ---------------------------
   Utilities (safe on iOS)
----------------------------*/
const $ = (id) => document.getElementById(id);
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const pct = (n) => `${Math.round(n)}%`;
const moneyFmt = (n) => `$${Math.max(0, Math.round(n)).toLocaleString()}`;
const deepClone = (obj) => JSON.parse(JSON.stringify(obj)); // avoids structuredClone iOS issues

function addLog(tag, msg) {
  const log = $("log");
  const div = document.createElement("div");
  div.className = "item";
  div.innerHTML = `<div class="tag">${tag}</div><div style="margin-top:6px;">${msg}</div>`;
  log.prepend(div);
}

function showSetup(show) {
  $("setupPanel").style.display = show ? "block" : "none";
  $("statsPanel").style.display = show ? "none" : "block";
}

function setPhasePill(phase) {
  const nice = phase[0].toUpperCase() + phase.slice(1);
  $("phasePill").textContent = `Phase: ${nice}`;
}

function setTurnPill(text) {
  $("turnPill").textContent = text;
}

/* ---------------------------
   Seeded PRNG (Mulberry32)
----------------------------*/
function xmur3(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return function () {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

function mulberry32(seed) {
  return function () {
    let t = (seed += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRng(seedString) {
  const s = seedString && seedString.trim() ? seedString.trim() : String(Date.now());
  const seed = xmur3(s)();
  const rnd = mulberry32(seed);
  return { seedString: s, rnd };
}

function rint(rnd, a, b) {
  return Math.floor(a + rnd() * (b - a + 1));
}
function rand(rnd, a, b) {
  return a + rnd() * (b - a);
}
function pick(rnd, arr) {
  return arr[Math.floor(rnd() * arr.length)];
}
function shuffle(rnd, arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ---------------------------
   Deck (shuffle bag)
----------------------------*/
function makeDeck(rnd, items) {
  return {
    items,
    order: shuffle(rnd, items.map((_, i) => i)),
    idx: 0,
    draw() {
      if (this.idx >= this.order.length) {
        this.order = shuffle(rnd, this.items.map((_, i) => i));
        this.idx = 0;
      }
      return this.items[this.order[this.idx++]];
    },
  };
}

/* ---------------------------
   Game Model
----------------------------*/
const DEFAULTS = {
  phase: "setup", // setup | primary | vp | general | presidency | gameover
  turn: 1,
  difficulty: "normal",
  candidate: { name: "Candidate", party: "Independent", tone: "neutral" },
  vp: null,

  country: { economy: 50, tension: 25, polarization: 50, mediaTrust: 50 },

  stats: {
    money: 50000,
    polls: 35,
    approval: 50,
    integrity: 85,
    scandal: 8,
    investigation: 0,
    legislation: 0,
    foreign: 0,
  },

  campaign: { primaryTurns: 10, generalTurns: 12 },
  presidency: { month: 1, termMonths: 48, reelectionMonth: 46 },

  flags: { nominated: false, elected: false, impeached: false, termComplete: false },
};

function difficultyMods(diff) {
  if (diff === "hard") return { oppBonus: 6, scandalMult: 1.15 };
  if (diff === "chaos") return { oppBonus: 10, scandalMult: 1.3 };
  return { oppBonus: 3, scandalMult: 1.0 };
}

/* ---------------------------
   Load Data
----------------------------*/
async function loadJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`Failed to load ${path}: ${res.status}`);
  return await res.json();
}

let DATA = null;

/* ---------------------------
   Game State (mutable)
----------------------------*/
let S = deepClone(DEFAULTS);
let RNG = makeRng("");
let DECKS = null;

/* ---------------------------
   UI Update
----------------------------*/
function updateStatsUI() {
  $("candName").textContent = S.candidate.name;
  $("candParty").textContent = S.candidate.party;
  $("candVP").textContent = S.vp ? S.vp.name : "—";

  const label = S.phase === "presidency" ? "Approval" : "Polling";
  $("pollLabel").textContent = label;
  const pollVal = S.phase === "presidency" ? S.stats.approval : S.stats.polls;
  $("polls").textContent = pct(pollVal);

  $("money").textContent = moneyFmt(S.stats.money);
  $("integrity").textContent = Math.round(S.stats.integrity);
  $("scandal").textContent = Math.round(S.stats.scandal);

  $("economy").textContent = Math.round(S.country.economy);
  $("tension").textContent = Math.round(S.country.tension);
  $("polar").textContent = Math.round(S.country.polarization);
  $("media").textContent = Math.round(S.country.mediaTrust);

  $("moneyBar").style.width = clamp(S.stats.money / 170000, 0, 1) * 100 + "%";
  $("pollBar").style.width = clamp(pollVal, 0, 100) + "%";
  $("intBar").style.width = clamp(S.stats.integrity, 0, 100) + "%";
  $("scandalBar").style.width = clamp(S.stats.scandal, 0, 100) + "%";
  $("ecoBar").style.width = clamp(S.country.economy, 0, 100) + "%";
  $("tenBar").style.width = clamp(S.country.tension, 0, 100) + "%";
  $("polBar").style.width = clamp(S.country.polarization, 0, 100) + "%";
  $("medBar").style.width = clamp(S.country.mediaTrust, 0, 100) + "%";

  const setClass = (id, cls) => ($(id).className = "fill " + cls);
  setClass("pollBar", pollVal >= 55 ? "good" : pollVal <= 40 ? "bad" : "warn");
  setClass("intBar", S.stats.integrity >= 70 ? "good" : S.stats.integrity <= 40 ? "bad" : "warn");
  setClass("scandalBar", S.stats.scandal >= 60 ? "bad" : S.stats.scandal <= 25 ? "good" : "warn");
  setClass("ecoBar", S.country.economy >= 60 ? "good" : S.country.economy <= 35 ? "bad" : "warn");
  setClass("tenBar", S.country.tension >= 60 ? "bad" : S.country.tension <= 25 ? "good" : "warn");
  setClass("polBar", S.country.polarization >= 65 ? "bad" : S.country.polarization <= 35 ? "good" : "warn");
  setClass("medBar", S.country.mediaTrust >= 60 ? "good" : S.country.mediaTrust <= 35 ? "bad" : "warn");

  let time = "—";
  if (S.phase === "primary") time = `Primary Turn ${S.turn}/${S.campaign.primaryTurns}`;
  if (S.phase === "general") time = `General Turn ${S.turn}/${S.campaign.generalTurns}`;
  if (S.phase === "vp") time = "VP Selection";
  if (S.phase === "presidency") time = `Month ${S.presidency.month}/${S.presidency.termMonths}`;
  $("timeText").textContent = time;

  let status = "";
  if (S.phase === "primary") status = `Nomination race: ${Math.round(S.stats.polls)}%`;
  if (S.phase === "general") status = `General race: ${Math.round(S.stats.polls)}%`;
  if (S.phase === "vp") status = "Pick a VP to balance appeal vs risk.";
  if (S.phase === "presidency") status = `Investigation: ${Math.round(S.stats.investigation)} | Foreign: ${Math.round(S.stats.foreign)} | Bills: ${Math.round(S.stats.legislation)}`;
  if (S.phase === "gameover") status = S.flags.impeached ? "Removed from office" : (S.flags.termComplete ? "Term ended" : "Run ended");
  $("statusText").textContent = status;
}

/* ---------------------------
   Effects + Drift
----------------------------*/
function clampAll() {
  S.stats.money = clamp(S.stats.money, 0, 9_999_999);
  S.stats.polls = clamp(S.stats.polls, 0, 100);
  S.stats.approval = clamp(S.stats.approval, 0, 100);
  S.stats.integrity = clamp(S.stats.integrity, 0, 100);
  S.stats.scandal = clamp(S.stats.scandal, 0, 100);
  S.stats.investigation = clamp(S.stats.investigation, 0, 100);

  S.country.economy = clamp(S.country.economy, 0, 100);
  S.country.tension = clamp(S.country.tension, 0, 100);
  S.country.polarization = clamp(S.country.polarization, 0, 100);
  S.country.mediaTrust = clamp(S.country.mediaTrust, 0, 100);
}

function backgroundDrift() {
  const { scandalMult } = difficultyMods(S.difficulty);

  // Campaign burn
  if (S.phase === "primary" || S.phase === "general") {
    S.stats.money = clamp(S.stats.money - rand(RNG.rnd, 1500, 5000), 0, 9_999_999);
    const polPenalty = (S.country.polarization - 50) / 200;
    S.stats.polls = clamp(S.stats.polls - polPenalty, 0, 100);
  }

  // Scandal "stickiness" with media trust
  const trustFactor = S.country.mediaTrust / 100;
  const integrityDamp = S.stats.integrity / 260;
  S.stats.scandal = clamp(S.stats.scandal - integrityDamp + trustFactor * 0.15, 0, 100);

  // Presidency drift
  if (S.phase === "presidency") {
    const ecoPull = (S.country.economy - 50) / 40;
    S.stats.approval = clamp(S.stats.approval + ecoPull, 0, 100);

    if (S.country.tension > 70) S.country.economy = clamp(S.country.economy - rand(RNG.rnd, 0, 2), 0, 100);

    // Leaks
    const leakChance = clamp((S.stats.scandal / 260) * (0.6 + trustFactor), 0, 0.65);
    if (RNG.rnd() < leakChance) {
      const bump = rand(RNG.rnd, 3, 8) * scandalMult;
      S.stats.investigation = clamp(S.stats.investigation + bump, 0, 100);
      addLog("LEAK", `A damaging leak hits. Investigation +${Math.round(bump)}.`);
    }

    // VP risk: periodic scandals
    if (S.vp && RNG.rnd() < S.vp.risk / 120) {
      const hit = rand(RNG.rnd, 2, 6);
      S.stats.scandal = clamp(S.stats.scandal + hit, 0, 100);
      S.stats.investigation = clamp(S.stats.investigation + hit * 0.8, 0, 100);
      addLog("VP", `${S.vp.name} faces a new controversy. Scandal +${Math.round(hit)}.`);
    }
  }

  clampAll();
}

function applyDelta({ dS = {}, dC = {} }, unethical = false) {
  const { scandalMult } = difficultyMods(S.difficulty);

  for (const k of Object.keys(dS)) if (k in S.stats) S.stats[k] += dS[k];
  for (const k of Object.keys(dC)) if (k in S.country) S.country[k] += dC[k];

  if (unethical) {
    S.stats.scandal = clamp(S.stats.scandal + 2 * scandalMult, 0, 100);
    if (S.phase === "presidency") S.stats.investigation = clamp(S.stats.investigation + 2 * scandalMult, 0, 100);
  }

  backgroundDrift();
  updateStatsUI();
}

/* ---------------------------
   Rendering Cards
----------------------------*/
function setCard(title, body) {
  $("cardTitle").textContent = title;
  $("cardBody").textContent = body;
}

function renderChoices(choiceDefs) {
  const wrap = $("choices");
  wrap.innerHTML = "";
  choiceDefs.forEach((c) => {
    const b = document.createElement("button");
    b.className = "btn";
    b.innerHTML = `<b>${c.text}</b><small>${c.hint || ""}</small>`;
    b.onclick = c.onClick;
    wrap.appendChild(b);
  });
}

function alwaysActions() {
  if (S.phase === "primary" || S.phase === "general") {
    return [
      {
        text: "Fundraise",
        hint: "+money, small scandal risk",
        onClick: () => {
          addLog("ACTION", "You grind donor calls and small-dollar email blasts.");
          applyDelta({ dS: { money: rand(RNG.rnd, 9000, 24000), scandal: rand(RNG.rnd, 0, 2), polls: rand(RNG.rnd, 0, 1) } });
          advanceCampaignTurn();
        },
      },
      {
        text: "Hold Rally",
        hint: "-money, +polls, may raise polarization",
        onClick: () => {
          addLog("ACTION", "You headline rallies in key regions.");
          applyDelta({ dS: { money: -rand(RNG.rnd, 6000, 18000), polls: rand(RNG.rnd, 1, 4) }, dC: { polarization: rand(RNG.rnd, 0, 2) } });
          advanceCampaignTurn();
        },
      },
      {
        text: "Run Ads",
        hint: "-money, +polls, may hit integrity",
        onClick: () => {
          addLog("ACTION", "Your campaign launches an ad push.");
          applyDelta({ dS: { money: -rand(RNG.rnd, 10000, 22000), polls: rand(RNG.rnd, 1, 4), integrity: -rand(RNG.rnd, 0, 2), scandal: rand(RNG.rnd, 0, 2) } });
          advanceCampaignTurn();
        },
      },
    ];
  }

  if (S.phase === "presidency") {
    return [
      {
        text: "Work Congress",
        hint: "+legislation, small +approval",
        onClick: () => {
          addLog("ACTION", "You negotiate votes, favors, and amendments.");
          applyDelta({ dS: { legislation: rand(RNG.rnd, 1, 3), approval: rand(RNG.rnd, 0, 2), integrity: rand(RNG.rnd, 0, 1) } });
          advancePresidency();
        },
      },
      {
        text: "Diplomacy Calls",
        hint: "+foreign, -tension",
        onClick: () => {
          addLog("ACTION", "You speak with leaders and cool disputes.");
          applyDelta({ dS: { foreign: rand(RNG.rnd, 1, 3) }, dC: { tension: -rand(RNG.rnd, 1, 4) } });
          advancePresidency();
        },
      },
      {
        text: "Executive Action",
        hint: "+approval, +investigation risk",
        onClick: () => {
          addLog("ACTION", "You sign a sweeping executive directive.");
          applyDelta({ dS: { approval: rand(RNG.rnd, 1, 4), integrity: -rand(RNG.rnd, 2, 5), investigation: rand(RNG.rnd, 2, 7), scandal: rand(RNG.rnd, 1, 4) } }, true);
          advancePresidency();
        },
      },
    ];
  }

  return [];
}

function renderEvent(event, tag) {
  setCard(event.title, event.body);

  const choiceDefs = event.choices.map((c) => ({
    text: c.text,
    hint: c.hint,
    onClick: () => {
      addLog(tag, c.log || "Decision made.");
      applyDelta({ dS: c.dS || {}, dC: c.dC || {} }, !!c.unethical);
      if (S.phase === "presidency") maybeTriggerImpeachment();
      if (S.phase !== "gameover") {
        if (S.phase === "primary" || S.phase === "general") advanceCampaignTurn();
        else if (S.phase === "presidency") advancePresidency();
      }
    },
  }));

  const actionHeader = { text: "Always-Available Actions", hint: " ", onClick: () => {} };
  const actions = alwaysActions();
  renderChoices([
    ...choiceDefs,
    // separator-ish
    { ...actionHeader, onClick: () => {} },
    ...actions,
  ]);
}

/* ---------------------------
   Phases
----------------------------*/
function startPrimaryOrVP() {
  const skipPrimary = S.candidate.party === "Independent" || S.candidate.party === "New Party";
  if (skipPrimary) {
    addLog("PRIMARY", "No party primary. You move straight to VP selection.");
    S.flags.nominated = true;
    startVP();
  } else {
    S.phase = "primary";
    S.turn = 1;
    setPhasePill(S.phase);
    setTurnPill(`Turn: P${S.turn}/${S.campaign.primaryTurns}`);
    renderEvent(DECKS.primary.draw(), "PRIMARY");
  }
}

function startVP() {
  S.phase = "vp";
  setPhasePill(S.phase);
  setTurnPill("Turn: VP");

  setCard("Pick Your VP", "Your VP affects polling, governing effectiveness, and scandal/impeachment risk.");
  const offer = shuffle(RNG.rnd, DATA.vps).slice(0, 4);

  renderChoices(
    offer.map((vp) => {
      const synergy = DATA.synergy[S.candidate.tone]?.[vp.archetype] ?? 0;
      const netAppeal = vp.appeal + synergy;
      const riskText = vp.risk >= 5 ? "High risk" : vp.risk <= 2 ? "Low risk" : "Moderate risk";
      return {
        text: `${vp.name} — ${vp.archetype}`,
        hint: `Appeal +${netAppeal} | Competence +${vp.competence} | Risk ${riskText} | Synergy +${synergy}`,
        onClick: () => {
          S.vp = deepClone(vp);
          S.vp.synergy = synergy;

          const pollBoost = netAppeal / 2 + rand(RNG.rnd, 0, 1);
          S.stats.polls = clamp(S.stats.polls + pollBoost, 0, 100);
          S.stats.integrity = clamp(S.stats.integrity + (vp.risk <= 2 ? 2 : vp.risk >= 5 ? -2 : 0), 0, 100);
          S.stats.scandal = clamp(S.stats.scandal + (vp.risk - 2), 0, 100);

          addLog("VP", `You select ${vp.name} (${vp.archetype}). Polls +${Math.round(pollBoost)}.`);
          startGeneral();
        },
      };
    })
  );
}

function startGeneral() {
  S.phase = "general";
  S.turn = 1;
  setPhasePill(S.phase);
  setTurnPill(`Turn: G${S.turn}/${S.campaign.generalTurns}`);
  renderEvent(DECKS.general.draw(), "GENERAL");
}

function startPresidency() {
  S.phase = "presidency";
  setPhasePill(S.phase);
  S.presidency.month = 1;
  setTurnPill(`Turn: M${S.presidency.month}/${S.presidency.termMonths}`);

  // Transition
  S.stats.approval = clamp(45 + (S.stats.polls - 50) * 0.6 + rand(RNG.rnd, -3, 3), 0, 100);
  S.stats.polls = 50;
  S.stats.investigation = clamp(S.stats.investigation - 5, 0, 100);

  if (S.vp) {
    S.stats.legislation += S.vp.competence / 2;
    S.country.economy = clamp(S.country.economy + S.vp.competence / 3, 0, 100);
  }

  addLog("RESULT", "You win the presidency. The governing phase begins.");
  updateStatsUI();
  renderPresEvent();
}

/* ---------------------------
   Campaign Advancements
----------------------------*/
function resolvePrimary() {
  const m = difficultyMods(S.difficulty);
  const toneFit = S.candidate.tone === "populist" ? (S.country.polarization - 50) / 25 : 0;

  const score =
    (S.stats.polls - 50) * 1.15 +
    Math.log10(1 + S.stats.money) * 7 +
    (S.stats.integrity - 50) * 0.45 -
    S.stats.scandal * 0.65 -
    m.oppBonus +
    toneFit;

  const winChance = clamp(0.5 + score / 115, 0.06, 0.94);
  const roll = RNG.rnd();
  addLog("PRIMARY", `Nomination chance ~${Math.round(winChance * 100)}%. Roll: ${Math.round(roll * 100)}%.`);

  if (roll < winChance) {
    S.flags.nominated = true;
    addLog("RESULT", `You win the ${S.candidate.party} nomination.`);
    startVP();
  } else {
    gameOver(false, "You lose the primary. Your run ends before the general election.");
  }
}

function resolveGeneral() {
  const m = difficultyMods(S.difficulty);

  const ecoMood = (S.country.economy - 50) * 0.3;
  const trustPenalty = (50 - S.country.mediaTrust) * 0.08;
  const polarPenalty = (S.country.polarization - 50) * 0.12;

  const vpBoost = S.vp ? (S.vp.appeal + (S.vp.synergy || 0)) * 0.45 : 0;
  const vpRiskPenalty = S.vp ? S.vp.risk * 0.55 : 0;

  const power =
    (S.stats.polls - 50) * 1.25 +
    Math.log10(1 + S.stats.money) * 6 +
    (S.stats.integrity - 50) * 0.4 -
    S.stats.scandal * 0.6 +
    ecoMood +
    vpBoost -
    vpRiskPenalty -
    polarPenalty -
    trustPenalty -
    (m.oppBonus + 2);

  const winChance = clamp(0.5 + power / 120, 0.05, 0.95);
  const roll = RNG.rnd();

  addLog("GENERAL", `Win chance ~${Math.round(winChance * 100)}%. Roll: ${Math.round(roll * 100)}%.`);

  if (roll < winChance) {
    S.flags.elected = true;
    startPresidency();
  } else {
    gameOver(false, "You lose the general election.");
  }
}

function advanceCampaignTurn() {
  const m = difficultyMods(S.difficulty);

  if (S.phase === "primary") {
    S.turn += 1;

    // Opponent pressure
    const opp = m.oppBonus + rand(RNG.rnd, 0, 4) + (S.country.polarization - 50) / 20;
    S.stats.polls = clamp(S.stats.polls - opp / 12, 0, 100);
    S.stats.polls = clamp(S.stats.polls - (S.stats.scandal / 130) * (0.7 + S.country.mediaTrust / 200), 0, 100);

    updateStatsUI();
    if (S.turn > S.campaign.primaryTurns) return resolvePrimary();
    setTurnPill(`Turn: P${S.turn}/${S.campaign.primaryTurns}`);
    renderEvent(DECKS.primary.draw(), "PRIMARY");
    return;
  }

  if (S.phase === "general") {
    S.turn += 1;

    const opp = m.oppBonus + 4 + rand(RNG.rnd, 0, 5) + (S.country.polarization - 50) / 18;
    S.stats.polls = clamp(S.stats.polls - opp / 11, 0, 100);
    S.stats.polls = clamp(S.stats.polls - (S.stats.scandal / 120) * (0.7 + S.country.mediaTrust / 180), 0, 100);

    if (S.vp) S.stats.polls = clamp(S.stats.polls + (S.vp.appeal + (S.vp.synergy || 0)) / 60, 0, 100);

    updateStatsUI();
    if (S.turn > S.campaign.generalTurns) return resolveGeneral();
    setTurnPill(`Turn: G${S.turn}/${S.campaign.generalTurns}`);
    renderEvent(DECKS.general.draw(), "GENERAL");
  }
}

/* ---------------------------
   Presidency Loop
----------------------------*/
function renderPresEvent() {
  // bias toward foreign if tension high
  const foreignBias = S.country.tension > 55 ? 0.65 : 0.45;
  const deck = RNG.rnd() < foreignBias ? DECKS.presForeign : DECKS.presDomestic;
  renderEvent(deck.draw(), "PRESIDENCY");
}

function maybeTriggerImpeachment() {
  if (S.phase !== "presidency") return;

  const m = difficultyMods(S.difficulty);
  const pol = (S.country.polarization - 50) * 0.35;
  const pressure = S.stats.investigation * 0.95 + S.stats.scandal * 0.6 + (60 - S.stats.integrity) * 0.65 + pol;

  const chance = clamp((pressure - 90) / 120, 0, 0.7) * m.scandalMult;

  if (RNG.rnd() < chance) {
    addLog("IMPEACHMENT", "The House launches impeachment proceedings.");

    const trialScore =
      (S.stats.approval - 50) * 0.95 +
      (S.stats.integrity - 50) * 0.85 -
      (S.stats.scandal - 30) * 0.75 -
      (S.country.polarization - 50) * 0.35 +
      (S.country.mediaTrust - 50) * 0.2;

    const convictChance = clamp(0.42 - trialScore / 105, 0.1, 0.88);
    addLog("TRIAL", `Senate conviction chance ~${Math.round(convictChance * 100)}%.`);

    if (RNG.rnd() < convictChance) {
      S.flags.impeached = true;
      gameOver(true, "You are convicted and removed from office.");
    } else {
      addLog("TRIAL", "You survive the trial — but your presidency is permanently weakened.");
      S.stats.approval = clamp(S.stats.approval - rand(RNG.rnd, 6, 14), 0, 100);
      S.stats.integrity = clamp(S.stats.integrity - rand(RNG.rnd, 3, 8), 0, 100);
      S.stats.investigation = clamp(S.stats.investigation - rand(RNG.rnd, 10, 22), 0, 100);
      updateStatsUI();
    }
  }
}

function advancePresidency() {
  if (S.phase !== "presidency") return;

  S.presidency.month += 1;
  setTurnPill(`Turn: M${S.presidency.month}/${S.presidency.termMonths}`);

  if (S.presidency.month === S.presidency.reelectionMonth) addLog("REELECTION", "Your advisors begin reelection planning. Scrutiny rises.");

  if (S.presidency.month > S.presidency.termMonths) {
    S.flags.termComplete = true;
    const score =
      (S.stats.approval - 50) * 1.1 +
      (S.country.economy - 50) * 0.9 +
      (S.stats.integrity - 50) * 0.6 -
      S.stats.scandal * 0.6 -
      (S.country.polarization - 50) * 0.25;

    const winChance = clamp(0.5 + score / 125, 0.08, 0.92);
    addLog("ELECTION", `Reelection chance ~${Math.round(winChance * 100)}%.`);
    if (RNG.rnd() < winChance) gameOver(false, "You secure a second term. (Prototype complete.)", true);
    else gameOver(false, "You lose reelection. (Prototype complete.)", true);
    return;
  }

  // background crisis
  if (RNG.rnd() < S.country.tension / 250) {
    const hit = rand(RNG.rnd, 1, 4);
    S.country.economy = clamp(S.country.economy - hit, 0, 100);
    addLog("CRISIS", `International uncertainty shakes markets. Economy -${Math.round(hit)}.`);
  }

  if (S.country.polarization > 70 && RNG.rnd() < 0.35) {
    const drop = rand(RNG.rnd, 1, 3);
    S.stats.approval = clamp(S.stats.approval - drop, 0, 100);
  }

  updateStatsUI();
  renderPresEvent();
}

/* ---------------------------
   Game Over
----------------------------*/
function gameOver(impeached, message, completed = false) {
  S.phase = "gameover";
  setPhasePill(S.phase);
  setTurnPill("Turn: —");

  setCard(impeached ? "Game Over: Impeached" : completed ? "Prototype Complete" : "Game Over", message);

  const legacy =
    S.stats.approval * 0.8 +
    S.country.economy * 0.7 +
    S.stats.integrity * 0.7 +
    S.stats.legislation * 2 +
    S.stats.foreign * 1.5 -
    S.stats.scandal * 0.95 -
    (S.flags.impeached ? 30 : 0) -
    (S.country.polarization - 50) * 0.25;

  const legacyText = legacy >= 140 ? "Exceptional legacy" : legacy >= 115 ? "Strong legacy" : legacy >= 95 ? "Mixed legacy" : legacy >= 75 ? "Weak legacy" : "Disastrous legacy";
  addLog("END", `Legacy Score: ${Math.round(legacy)} (${legacyText}).`);

  renderChoices([
    {
      text: "Play Again",
      hint: "New randomized country + reshuffled events",
      onClick: () => resetGame(),
    },
  ]);

  updateStatsUI();
}

/* ---------------------------
   Start / Reset
----------------------------*/
function resetGame() {
  S = deepClone(DEFAULTS);
  DECKS = null;
  $("log").innerHTML = "";
  showSetup(true);
  setCard("Setup", "Enter your candidate details and start your run.");
  $("choices").innerHTML = "";
  setPhasePill(S.phase);
  setTurnPill("Turn: —");
  updateStatsUI();
}

function startRun() {
  const name = ($("nameInput").value || "").trim() || "Candidate";
  const party = $("partySelect").value;
  const tone = $("toneSelect").value;
  const diff = $("diffSelect").value;
  const seed = ($("seedInput").value || "").trim();

  S = deepClone(DEFAULTS);
  S.candidate = { name, party, tone };
  S.difficulty = diff;

  RNG = makeRng(seed);

  // Randomize country baseline each save
  S.country.economy = clamp(rint(RNG.rnd, 35, 70), 0, 100);
  S.country.tension = clamp(rint(RNG.rnd, 15, 60), 0, 100);
  S.country.polarization = clamp(rint(RNG.rnd, 35, 80), 0, 100);
  S.country.mediaTrust = clamp(rint(RNG.rnd, 30, 75), 0, 100);

  // Starting stats
  S.stats.money = 50000 + rint(RNG.rnd, -8000, 12000);
  S.stats.polls = 34 + rint(RNG.rnd, -4, 6);
  S.stats.integrity = 85 + rint(RNG.rnd, -6, 6);
  S.stats.scandal = 8 + rint(RNG.rnd, -3, 5);
  S.stats.investigation = 0;

  // Tone tweaks
  if (tone === "populist") {
    if (S.country.polarization > 60) S.stats.polls += 2;
    S.stats.polls += 2;
    S.stats.integrity -= 2;
    S.stats.scandal += 1;
  }
  if (tone === "technocrat") {
    S.stats.integrity += 3;
    S.stats.money -= 5000;
  }
  if (tone === "hardline") {
    S.stats.polls += 1;
    S.country.tension += 3;
    S.stats.integrity -= 3;
  }

  // Difficulty tweaks
  if (diff === "hard") {
    S.stats.money -= 8000;
    S.stats.polls -= 2;
    S.country.polarization += 2;
  }
  if (diff === "chaos") {
    S.stats.money -= 12000;
    S.stats.polls -= 4;
    S.stats.scandal += 4;
    S.country.tension += 6;
    S.country.polarization += 4;
  }

  clampAll();

  // Build decks
  DECKS = {
    primary: makeDeck(RNG.rnd, DATA.primaryEvents),
    general: makeDeck(RNG.rnd, DATA.generalEvents),
    presDomestic: makeDeck(RNG.rnd, DATA.presidencyEvents.filter((e) => e.type === "domestic")),
    presForeign: makeDeck(RNG.rnd, DATA.presidencyEvents.filter((e) => e.type === "foreign")),
  };

  showSetup(false);
  S.phase = "setup"; // will be advanced
  setPhasePill("setup");
  addLog("START", `${S.candidate.name} launches a ${party} run (${diff}).`);
  addLog("SEED", `Seed: ${RNG.seedString}`);
  addLog(
    "COUNTRY",
    `Baseline — Economy ${Math.round(S.country.economy)}, Tension ${Math.round(S.country.tension)}, Polarization ${Math.round(S.country.polarization)}, Media Trust ${Math.round(S.country.mediaTrust)}.`
  );

  updateStatsUI();
  startPrimaryOrVP();
}

/* ---------------------------
   Boot
----------------------------*/
async function boot() {
  // Data layout: keep JSON small; you can expand to thousands later.
  const [primaryEvents, generalEvents, presidencyEvents, vps, synergy] = await Promise.all([
    loadJson("./data_primary.json"),
    loadJson("./data_general.json"),
    loadJson("./data_presidency.json"),
    loadJson("./data_vps.json"),
    loadJson("./data_synergy.json"),
  ]);

  DATA = { primaryEvents, generalEvents, presidencyEvents, vps, synergy };

  $("startBtn").addEventListener("click", startRun);
  $("resetBtn").addEventListener("click", resetGame);

  resetGame();
}

boot().catch((e) => {
  console.error(e);
  alert("Failed to load game data. If you opened this as a file, use a local server.\n\nDetails: " + e.message);
});
