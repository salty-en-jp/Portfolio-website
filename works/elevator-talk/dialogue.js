// Elevator Talk 対話モード（MVP）
// 仕様：docs/elevator-talk-dialogue-spec.md
// エレベーターで乗り合わせた相手（AI）と雑談する。やりとり1回ごとに1階上がり、
// 相手の話に応じた返事（評価できるやりとり）と新しい表現の数で、次の階が開く。
(function () {
  "use strict";

  const ENDPOINT = (window.ELEVATOR_TALK_CONFIG || {}).feedbackEndpoint || "";
  const BUILDING = window.BUILDING || [];
  // 自分の番の持ち時間は、行き先の階で変える（はじめは長く、上の階ほどとっさに返す練習に）
  const turnSeconds = (dest) => (dest <= 3 ? 20 : dest <= 5 ? 15 : 10);
  const STORE_KEY = "elevatorTalk.dialogue";
  const MISTAKES_KEY = "elevatorTalk.mistakes";
  const ROLES = ["shopper", "staff", "tourist", "gym", "student", "worker"];
  const FIRST_EXAMPLES = [
    "Hi! I'm going up to the 3rd floor.",
    "Yes! I'm going to the bookstore.",
    "Hello! It's busy today, isn't it?",
    "Hi! Where are you going?"
  ];

  // レベルごとの手がかり（仕様書 3章）
  const ONE_WAY_HINTS = ["Hi! / Hello!", "I'm going to ___.", "Nice to meet you."];
  const TALK_HINTS = [
    ["相づち", "That sounds fun! / Oh, really? / I see."],
    ["聞き返し", "Sorry, could you say that again?"],
    ["質問を返す", "What about you?"],
    ["時間をかせぐ", "Let me think..."]
  ];

  const $ = (id) => document.getElementById(id);
  const el = {
    unavailable: $("dlgUnavailable"), setup: $("dlgSetup"), dest: $("dlgDest"), start: $("dlgStart"),
    progress: $("dlgProgress"), stage: $("dlgStage"), floors: $("dlgFloors"), car: $("dlgCar"),
    floorLabel: $("dlgFloorLabel"), log: $("dlgLog"), hints: $("dlgHints"), turn: $("dlgTurn"),
    seconds: $("dlgSeconds"), input: $("dlgInput"), send: $("dlgSend"), mic: $("dlgMic"),
    status: $("dlgStatus"), summary: $("dlgSummary"), micState: $("dlgMicState"),
    mapCount: $("dlgMapCount"), map: $("dlgMap"), bookCount: $("dlgBookCount"), book: $("dlgBook"),
    progressBox: $("dlgProgressBox"), progressCount: $("dlgProgressCount"), progressBody: $("dlgProgressBody")
  };
  if (!el.start) return;

  // 公開するまではタブを隠す（?dialogue を付けたときだけ表示して確認できる）
  const enabled = (window.ELEVATOR_TALK_CONFIG || {}).dialogueEnabled === true || /[?&]dialogue(=|&|$)/.test(location.search);
  if (!enabled) {
    const tab = document.querySelector('.tab[data-tab="dialogue"]');
    if (tab) tab.hidden = true;
    return;
  }

  // ---------- 保存 ----------
  function load() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(STORE_KEY) || "null"); } catch (e) { /* 使えないときは初期値 */ }
    s = s && typeof s === "object" ? s : {};
    return {
      unlocked: Number.isFinite(s.unlocked) ? Math.min(100, Math.max(2, s.unlocked)) : 2,
      evaluated: s.evaluated || 0,
      newExpr: s.newExpr || 0,
      phrasebook: Array.isArray(s.phrasebook) ? s.phrasebook : [],
      map: s.map && typeof s.map === "object" ? s.map : {},
      logs: Array.isArray(s.logs) ? s.logs : [],
      // 最初の会話は、記録が50回を超えても消えないように別に残す（上達記録で比べるため）
      firstLog: s.firstLog || (Array.isArray(s.logs) && s.logs[0]) || null,
      milestones: Array.isArray(s.milestones) ? s.milestones : [],
      rides: Number.isFinite(s.rides) ? s.rides : (Array.isArray(s.logs) ? s.logs.length : 0),
      aiCalls: s.aiCalls || 0,
      aiFailures: s.aiFailures || 0
    };
  }
  function save(s) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch (e) { /* 保存できなくても続ける */ }
  }
  let state = load();

  // 次の階を開くのに必要な数。はじめは低くして、最初の数回で飽きないようにする（2026-12-14 に変更）
  //   評価できるやりとり：3回から、5階ごとに＋1
  //   新しい表現　　　　：1回から、10階ごとに＋1
  function need(nextFloor) {
    return {
      evaluated: 3 + Math.floor((nextFloor - 1) / 5),
      newExpr: 1 + Math.floor((nextFloor - 1) / 10)
    };
  }

  function track(name, params) {
    if (typeof window.gtag === "function") window.gtag("event", name, params || {});
  }

  // ---------- 行き先の選択 ----------
  function renderSetup() {
    const current = Number(el.dest.value) || state.unlocked;
    el.dest.replaceChildren();
    for (let f = 2; f <= state.unlocked; f++) el.dest.append(new Option(f + "F", String(f)));
    el.dest.value = String(Math.min(current, state.unlocked));
    renderCollections();
    if (state.unlocked >= 100) {
      // 最上階は見せない（上限がないかのようにふるまう）
      el.progress.textContent = "これまでに開いた階：" + state.unlocked + "F";
      return;
    }
    const next = state.unlocked + 1;
    const n = need(next);
    el.progress.textContent =
      "次の階（" + next + "F）まで：評価できるやりとり " + Math.min(state.evaluated, n.evaluated) + "/" + n.evaluated +
      "・新しい表現 " + Math.min(state.newExpr, n.newExpr) + "/" + n.newExpr;
  }

  // ---------- 上達記録 ----------
  // 最初の会話と最近の会話を並べ、数字と実際の発言で上達を見せる。10階ごとの記録も残す
  function myLinesOf(log) {
    return (log.turns || []).filter((t) => t.who === "me" && t.text !== "(silence)").map((t) => t.text);
  }
  function metrics(log) {
    const lines = myLinesOf(log);
    const words = lines.reduce((n, t) => n + (t.match(/[A-Za-z']+/g) || []).length, 0);
    const myTurns = (log.turns || []).filter((t) => t.who === "me").length;
    return {
      at: log.at, dest: log.dest,
      avgWords: lines.length ? Math.round((words / lines.length) * 10) / 10 : 0,
      evaluated: log.evaluated || 0, myTurns,
      newExpr: log.newExpr || 0, stuck: log.stuck || 0, escapes: log.escapes || 0
    };
  }
  const day = (iso) => { try { const d = new Date(iso); return (d.getMonth() + 1) + "/" + d.getDate(); } catch (e) { return ""; } };

  function renderProgress() {
    if (!el.progressBox) return;
    const latest = state.logs[state.logs.length - 1];
    el.progressCount.textContent = "乗った回数 " + state.rides + "・開いた階 " + state.unlocked + "F";
    if (!state.firstLog || !latest) {
      el.progressBody.replaceChildren(h("p", "まだ記録がありません。乗るたびに、ここで最初の会話と最近の会話を比べられます。", "muted"));
      return;
    }
    const a = metrics(state.firstLog);
    const b = metrics(latest);
    const same = state.firstLog.at === latest.at;
    const table = document.createElement("table");
    table.className = "dlg-progress-table";
    const head = document.createElement("tr");
    head.append(h("th", ""), h("th", "最初（" + day(a.at) + "・" + a.dest + "F）"), h("th", same ? "最近（まだ1回目）" : "最近（" + day(b.at) + "・" + b.dest + "F）"));
    table.append(head);
    const rows = [
      ["1回の発言の平均語数", a.avgWords + " 語", b.avgWords + " 語"],
      ["相手の話に応じた返事", a.evaluated + " / " + a.myTurns, b.evaluated + " / " + b.myTurns],
      ["新しい表現", a.newExpr, b.newExpr],
      ["詰まった回数", a.stuck, b.stuck],
      ["逃げ道を使えた回数", a.escapes, b.escapes]
    ];
    rows.forEach(([label, x, y]) => {
      const tr = document.createElement("tr");
      tr.append(h("th", label), h("td", String(x)), h("td", String(y)));
      table.append(tr);
    });
    const lines = document.createElement("div");
    lines.className = "dlg-progress-lines";
    [["最初の会話で話したこと", state.firstLog], ["最近の会話で話したこと", latest]].forEach(([title, log]) => {
      const box = document.createElement("div");
      box.append(h("p", title, "dlg-hint-label"));
      const ul = document.createElement("ul");
      const mine = myLinesOf(log);
      (mine.length ? mine : ["（発言なし）"]).forEach((t) => ul.append(h("li", t)));
      box.append(ul);
      lines.append(box);
    });
    const parts = [table, lines];
    if (state.milestones.length) {
      const ms = document.createElement("div");
      ms.append(h("p", "10階ごとの記録", "dlg-hint-label"));
      const ul = document.createElement("ul");
      ul.className = "dlg-milestones";
      state.milestones.forEach((m) => {
        ul.append(h("li", m.floor + "F 到達（" + day(m.at) + "）：平均 " + m.avgWords + " 語・応じた返事 " + m.evaluated + "/" + m.myTurns + "・「" + (m.lines[0] || "") + "」"));
      });
      ms.append(ul);
      parts.push(ms);
    }
    parts.push(h("p", "1回ごとの数字は、行き先や相手によって上下します。何回か乗ってから見比べてみてください。", "note"));
    if (state.aiCalls) parts.push(h("p", "AI の返事が来なかった回数：" + state.aiFailures + "（呼び出し " + state.aiCalls + " 回中）", "note"));
    el.progressBody.replaceChildren(...parts);
  }

  // ---------- フロアマップと表現帳 ----------
  // マップは開いた階まで、上から並べる。施設の名前は会話で応じると、くわしい情報は自分から質問するとわかる
  function renderCollections() {
    renderProgress();
    if (!el.map) return;
    let names = 0;
    let details = 0;
    const rows = [];
    for (let f = state.unlocked; f >= 1; f--) {
      const b = BUILDING.find((x) => x.floor === f);
      const m = (b && state.map[b.id]) || {};
      if (m.name) names++;
      if (m.detail) details++;
      const li = document.createElement("li");
      li.className = "dlg-floor" + (m.name ? " is-found" : "") + (m.detail ? " is-complete" : "");
      const no = document.createElement("span");
      no.className = "dlg-floor-no";
      no.textContent = f + "F";
      const body = document.createElement("div");
      const name = document.createElement("p");
      name.className = "dlg-floor-name";
      name.textContent = m.name && b ? b.name : "？？？";
      const detail = document.createElement("p");
      detail.className = "dlg-floor-detail";
      detail.textContent = m.detail && b ? b.detail
        : m.name ? "くわしいことは、まだわからない（この施設について、相手に質問してみよう）"
          : "会話の中で、この階の施設が話題に出るかも";
      body.append(name, detail);
      li.append(no, body);
      rows.push(li);
    }
    const more = document.createElement("li");
    more.className = "dlg-floor is-locked";
    more.textContent = "この上の階は、まだ開いていません";
    el.map.replaceChildren(more, ...rows);
    el.mapCount.textContent = "見つけた施設 " + names + "・くわしくわかった施設 " + details;

    const list = state.phrasebook.slice().reverse();
    el.bookCount.textContent = "集めた表現 " + list.length;
    if (!list.length) {
      el.book.replaceChildren(h("li", "まだありません。会話で、型にない言い回しを使うとここにたまります。", "muted"));
    } else {
      el.book.replaceChildren(...list.map((t) => h("li", t)));
    }
  }

  // 行き先から、乗る階・話し始める人・手がかりを決める（仕様書 2〜3章）
  function plan(dest) {
    const start = dest <= 5 ? 1 : dest - 4; // 案A：高い階では少し下から乗る
    const level = Math.min(5, dest - 1);
    return {
      start, dest, level,
      partnerStarts: level <= 2,
      showText: level <= 4,
      role: ROLES[Math.floor(Math.random() * ROLES.length)]
    };
  }

  function facilitiesFor(ride) {
    const lo = Math.max(1, ride.start - 1);
    const hi = Math.min(BUILDING.length, ride.dest + 2);
    return BUILDING.filter((b) => b.floor >= lo && b.floor <= hi).slice(0, 8)
      .map((b) => ({ id: b.id, floor: b.floor, name: b.nameEn, detail: b.detail }));
  }

  // ---------- 1回の乗車 ----------
  let ride = null;

  function paintElevator() {
    el.floors.replaceChildren();
    for (let f = ride.dest; f >= ride.start; f--) {
      const li = document.createElement("li");
      li.textContent = f + "F";
      el.floors.append(li);
    }
    const span = Math.max(1, ride.dest - ride.start);
    el.car.style.setProperty("--progress", String((ride.floor - ride.start) / span));
    el.floorLabel.textContent = ride.floor >= ride.dest ? ride.dest + "F に到着" : ride.floor + "F → " + ride.dest + "F";
  }

  // 自分から話しかける最初の番（行き先 4F 以上）は、フロアマップで見つけた施設を話題の例として出す
  function topicHint() {
    const found = BUILDING.filter((x) => x.floor <= state.unlocked && state.map[x.id] && state.map[x.id].name);
    const near = found.filter((x) => x.floor >= ride.start - 1 && x.floor <= ride.dest + 2);
    const pool = (near.length ? near : found).slice().sort(() => Math.random() - 0.5).slice(0, 3);
    const box = document.createElement("div");
    box.className = "dlg-topic";
    box.append(h("p", "あなたから話しかける番。フロアマップで見つけた施設を話題にしてみよう", "dlg-hint-label"));
    const ul = document.createElement("ul");
    if (pool.length) {
      pool.forEach((x) => {
        const li = document.createElement("li");
        const tag = h("span", x.floor + "F", "floor-tag");
        li.append(tag, document.createTextNode(x.nameEn.replace(/\s*\(.*\)\s*$/, "")));
        ul.append(li);
      });
      box.append(ul, h("p", "例：Have you been to the ___ on the 3rd floor?", "note"));
    } else {
      ul.append(h("li", "Hi! Where are you going?"), h("li", "Is it busy today?"));
      box.append(ul, h("p", "まだ施設を見つけていないので、どこでも使える話しかけ方の例です。", "note"));
    }
    el.hints.append(box);
  }

  function renderHints(firstTurn) {
    el.hints.replaceChildren();
    if (firstTurn && !ride.partnerStarts) topicHint();
    let rows = [];
    if (ride.level === 1) rows = ONE_WAY_HINTS.map((t) => ["", t]);
    else if (ride.level === 2 || (ride.level === 3 && firstTurn)) rows = TALK_HINTS;
    if (!rows.length) return;
    const p = document.createElement("p");
    p.className = "dlg-hint-label";
    p.textContent = "使える型";
    const ul = document.createElement("ul");
    rows.forEach(([label, text]) => {
      const li = document.createElement("li");
      if (label) {
        const b = document.createElement("span");
        b.className = "floor-tag";
        b.textContent = label;
        li.append(b);
      }
      li.append(document.createTextNode(text));
      ul.append(li);
    });
    el.hints.append(p, ul);
  }

  function addBubble(who, text) {
    const div = document.createElement("div");
    div.className = "dlg-msg " + (who === "me" ? "is-me" : "is-partner");
    const name = document.createElement("span");
    name.className = "dlg-who";
    name.textContent = who === "me" ? "あなた" : "相手";
    const body = document.createElement("p");
    if (who === "partner" && !ride.showText) {
      body.className = "dlg-hidden";
      body.textContent = "（声だけ）";
      const reveal = document.createElement("button");
      reveal.type = "button";
      reveal.className = "dlg-link";
      reveal.textContent = "文字を見る";
      reveal.addEventListener("click", () => { body.textContent = text; body.className = ""; reveal.remove(); });
      div.append(name, body, reveal);
    } else {
      body.textContent = text;
      div.append(name, body);
    }
    if (who === "partner" && "speechSynthesis" in window) {
      const again = document.createElement("button");
      again.type = "button";
      again.className = "dlg-link";
      again.textContent = "もう一度聞く";
      again.addEventListener("click", () => speak(text));
      div.append(again);
    }
    el.log.append(div);
    div.scrollIntoView({ block: "nearest" });
  }

  // 相手の返事を読み上げる。読み上げられないブラウザでは、文字を必ず見せる
  function speak(text) {
    return new Promise((resolve) => {
      if (!("speechSynthesis" in window)) { resolve(); return; }
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = "en-US";
        u.rate = 0.95;
        const done = () => { clearTimeout(t); resolve(); };
        const t = setTimeout(done, 15000);
        u.onend = done;
        u.onerror = done;
        window.speechSynthesis.speak(u);
      } catch (e) { resolve(); }
    });
  }

  async function callChat(action) {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "chat", action, role: ride.role, floor: ride.floor, dest: ride.dest,
        history: ride.turns.slice(-12), facilities: ride.facilities
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || typeof data.reply !== "string") {
      const err = new Error("chat");
      // 古いサーバー（フィードバック専用）は reply を返さない
      err.notReady = res.status === 400 || (res.ok && typeof data.reply !== "string");
      err.limit = res.status === 429;
      err.busy = res.status === 503 || data.status === 503;
      throw err;
    }
    return data;
  }

  function showError(err) {
    el.turn.hidden = true;
    el.status.textContent = err.quit
      ? "乗車をやめました。行き先を選んで、もう一度乗れます。"
      : err.notReady
        ? "対話モード用のサーバーがまだ更新されていません。しばらくしてからもう一度試してください。"
        : err.limit
          ? "今日の利用の上限に達しました。時間をおいてもう一度試してください。"
          : "相手の返事を受け取れませんでした。通信を確かめて、もう一度乗ってください。";
    el.setup.hidden = false;
    ride = null;
  }

  // 相手の返事を受け取れなかったとき、乗車を最初からにせず、その番だけ送り直せるようにする
  function offerRetry(err) {
    return new Promise((resolve) => {
      el.status.textContent = "";
      const box = document.createElement("div");
      box.className = "dlg-retry";
      box.append(h("p", err.busy
        ? "AI が混み合っています。少し待ってから、もう一度送ってください（あなたの返事は消えていません）。"
        : "相手の返事を受け取れませんでした。通信を確かめて、もう一度送ってください（あなたの返事は消えていません）。"));
      const again = document.createElement("button");
      again.type = "button";
      again.className = "primary";
      again.textContent = "もう一度送る";
      const quit = document.createElement("button");
      quit.type = "button";
      quit.className = "ghost";
      quit.textContent = "この乗車をやめる";
      const row = document.createElement("div");
      row.className = "actions";
      row.append(again, quit);
      box.append(row);
      el.status.after(box);
      again.addEventListener("click", () => { box.remove(); resolve(true); });
      quit.addEventListener("click", () => { box.remove(); resolve(false); });
      box.scrollIntoView({ block: "nearest" });
    });
  }

  // 相手に話してもらう。失敗したら、送り直すかやめるかを選んでもらう。
  // AI の呼び出し回数と、返事が来なかった回数も数える（W12 で直す前と後を比べるため）
  async function askPartner(action) {
    for (;;) {
      el.status.textContent = action === "open" ? "相手が話しかけてきます…" : "相手が考えています…";
      state.aiCalls++;
      try {
        const data = await callChat(action);
        save(state);
        return data;
      } catch (err) {
        state.aiFailures++;
        save(state);
        if (err.notReady || err.limit) { showError(err); return null; }
        const retry = await offerRetry(err);
        if (!retry) { showError({ quit: true }); return null; }
      }
    }
  }

  async function startRide() {
    if (!ENDPOINT) return;
    const p = plan(Number(el.dest.value) || 2);
    ride = { ...p, floor: p.start, turns: [], judged: [], stuck: 0, escapes: 0, facilities: [], at: new Date().toISOString() };
    ride.facilities = facilitiesFor(ride);
    el.summary.hidden = true;
    el.setup.hidden = true;
    document.querySelectorAll(".dlg-arrived").forEach((x) => x.remove());
    el.stage.hidden = false;
    el.log.replaceChildren();
    el.status.textContent = "";
    paintElevator();
    track("dlg_start", { dest: ride.dest });
    if (ride.partnerStarts) {
      const data = await askPartner("open");
      if (!data) return;
      ride.turns.push({ who: "partner", text: data.reply });
      addBubble("partner", data.reply);
      el.status.textContent = "";
      await speak(data.reply);
    } else {
      el.status.textContent = "あなたから話しかけてみましょう。";
    }
    beginTurn();
  }

  // ---------- 自分の番（10秒） ----------
  let turnTimer = null;
  let turnEnds = 0;

  function beginTurn() {
    if (!ride) return;
    const firstTurn = !ride.turns.some((t) => t.who === "me");
    renderHints(firstTurn);
    el.input.value = "";
    // 例文は乗車の最初の番だけ。毎回同じ文にならないように、いくつかから選ぶ
    el.input.placeholder = firstTurn ? "例：" + FIRST_EXAMPLES[Math.floor(Math.random() * FIRST_EXAMPLES.length)] : "";
    el.turn.hidden = false;
    // スマホでは会話の欄が下にあるので、入力欄とマイクのボタンが見える所まで動かす
    el.turn.scrollIntoView({ block: "nearest", behavior: "smooth" });
    el.send.disabled = false;
    const secs = turnSeconds(ride.dest);
    turnEnds = Date.now() + secs * 1000;
    el.seconds.textContent = String(secs);
    clearInterval(turnTimer);
    turnTimer = setInterval(tickTurn, 200);
    // マイクを使うときは入力欄を選ばない（スマホのキーボードが開き、キーボードの音声入力に切りかわるのを防ぐ）
    if (micOn) { retries = 0; startMic(); } else el.input.focus({ preventScroll: true });
  }

  function tickTurn() {
    const left = Math.max(0, (turnEnds - Date.now()) / 1000);
    el.seconds.textContent = String(Math.ceil(left));
    if (left <= 0) sendTurn();
  }

  async function sendTurn() {
    if (!ride || el.send.disabled) return;
    clearInterval(turnTimer);
    stopMic();
    el.send.disabled = true;
    const raw = el.input.value.trim();
    const text = raw.length ? raw : "(silence)";
    if (!raw.length) ride.stuck++;
    if (/let me think|could you say that again|what do you mean/i.test(raw)) ride.escapes++;
    ride.turns.push({ who: "me", text });
    addBubble("me", raw.length ? raw : "（時間切れ）");
    el.turn.hidden = true;
    el.hints.replaceChildren();
    ride.floor++;
    paintElevator();
    const last = ride.floor >= ride.dest;
    const data = await askPartner(last ? "close" : "reply");
    if (!data) return;
    if (data.judge) ride.judged.push({ text, ...data.judge });
    ride.turns.push({ who: "partner", text: data.reply });
    addBubble("partner", data.reply);
    el.status.textContent = "";
    await speak(data.reply);
    if (last) arrive();
    else beginTurn();
  }

  el.send.addEventListener("click", sendTurn);
  el.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendTurn(); }
  });
  el.start.addEventListener("click", startRide);

  // ---------- マイク（使えるブラウザだけ） ----------
  // スマホのブラウザは、少し黙るとマイクを自動で止める。前のマイクが止まりきる前に次を起動すると失敗する。
  // そのため、マイクは1つずつ順に起動し、自分の番のあいだは止まっても自動で再開する。
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;   // いま動いている（または止まりかけの）マイク
  let micOn = false;        // マイクを使う設定
  let listening = false;    // いま聞き取っているか
  let wantListening = false; // 自分の番の間は聞き取りたい
  let retries = 0;
  let heardBefore = "";     // マイクを再開したとき、それまでに聞き取った分を残す

  function micLabel() {
    if (!micOn) return "マイクを使う";
    if (listening) return "聞き取り中…（押すとオフ）";
    return wantListening ? "マイクを再開する" : "マイクを使う（オン）";
  }
  function paintMic() {
    el.mic.textContent = micLabel();
    el.mic.setAttribute("aria-pressed", micOn ? "true" : "false");
    el.mic.classList.toggle("is-on", micOn && listening);
    if (el.micState) {
      el.micState.textContent = !micOn ? ""
        : listening ? "● 英語で聞き取っています。入力欄は押さずに、そのまま話してください。"
          : wantListening ? "マイクが止まっています。「マイクを再開する」を押してください。" : "";
    }
  }

  if (Recognition) {
    el.mic.hidden = false;
    el.mic.addEventListener("click", () => {
      const turnActive = ride && !el.turn.hidden;
      if (micOn && turnActive && !listening) {
        // 止まっていたマイクを、ボタンを押して再開する（スマホでは押した操作から起動するのが確実）
        retries = 0;
        startMic();
        return;
      }
      micOn = !micOn;
      if (micOn && turnActive) { retries = 0; startMic(); }
      if (!micOn) stopMic();
      paintMic();
    });
    paintMic();
  }

  function startMic() {
    if (!Recognition || !micOn) return;
    wantListening = true;
    if (recognition) { paintMic(); return; } // 前のマイクが止まりきるのを待つ（onend から再開する）
    const r = new Recognition();
    recognition = r;
    r.lang = "en-US";
    r.interimResults = true;
    r.continuous = true;
    heardBefore = el.input.value.trim();
    r.onresult = (event) => {
      let text = "";
      for (let i = 0; i < event.results.length; i++) text += event.results[i][0].transcript;
      el.input.value = (heardBefore ? heardBefore + " " : "") + text.trim();
      retries = 0;
    };
    r.onerror = (event) => {
      if (event && (event.error === "not-allowed" || event.error === "service-not-allowed")) {
        micOn = false;
        wantListening = false;
        el.status.textContent = "マイクの使用が許可されていません。ブラウザの設定で許可するか、キーボードで入力してください。";
      }
    };
    r.onend = () => {
      if (recognition === r) recognition = null;
      listening = false;
      // 自分の番のあいだに止まったら、少し待って再開する（回数に上限を設ける）
      if (wantListening && micOn && ride && !el.turn.hidden && retries < 8) {
        retries++;
        setTimeout(startMic, 250);
      }
      paintMic();
    };
    try {
      r.start();
      listening = true;
    } catch (e) {
      // 前のマイクがまだ動いているなど。少し待ってやり直す
      if (recognition === r) recognition = null;
      listening = false;
      if (retries < 8) { retries++; setTimeout(startMic, 300); }
    }
    paintMic();
  }

  function stopMic() {
    wantListening = false;
    const r = recognition;
    listening = false;
    // recognition は onend が来るまで残し、次の起動はそのあとにする
    try { if (r) r.abort(); } catch (e) { if (recognition === r) recognition = null; }
    paintMic();
  }

  // ---------- 到着とふりかえり ----------
  const norm = (t) => String(t).toLowerCase().replace(/[^a-z' ]/g, " ").replace(/\s+/g, " ").trim();

  function arrive() {
    const shownHints = norm(ONE_WAY_HINTS.concat(TALK_HINTS.map((h) => h[1])).join(" "));
    const book = new Set(state.phrasebook.map(norm));
    let evaluated = 0;
    const fresh = [];
    const found = [];
    ride.judged.forEach((j) => {
      if (j.relevant) evaluated++;
      (j.expressions || []).forEach((e) => {
        const n = norm(e);
        if (n.split(" ").length < 2 || book.has(n) || shownHints.includes(n)) return;
        book.add(n);
        fresh.push(e);
      });
      if (j.relevant && j.facility_id) {
        const m = state.map[j.facility_id] || { name: false, detail: false };
        const before = JSON.stringify(m);
        m.name = true;
        if (j.asked_about_facility) m.detail = true;
        state.map[j.facility_id] = m;
        if (JSON.stringify(m) !== before) found.push({ id: j.facility_id, detail: m.detail });
      }
    });

    state.phrasebook = state.phrasebook.concat(fresh).slice(-500);
    state.evaluated += evaluated;
    state.newExpr += fresh.length;
    let unlockedNow = 0;
    if (state.unlocked < 100) {
      const n = need(state.unlocked + 1);
      if (state.evaluated >= n.evaluated && state.newExpr >= n.newExpr) {
        state.unlocked++;
        state.evaluated = 0;
        state.newExpr = 0;
        unlockedNow = state.unlocked;
      }
    }
    // 上達記録のために、会話をブラウザに残しておく
    const log = {
      at: ride.at, start: ride.start, dest: ride.dest, role: ride.role,
      turns: ride.turns, evaluated, newExpr: fresh.length, stuck: ride.stuck, escapes: ride.escapes
    };
    state.logs.push(log);
    state.logs = state.logs.slice(-50);
    state.rides++;
    if (!state.firstLog) state.firstLog = log;
    // 10階ごとに、そのときの会話を上達記録に残す
    if (unlockedNow && unlockedNow % 10 === 0) {
      state.milestones.push({ floor: unlockedNow, ...metrics(log), lines: myLinesOf(log).slice(0, 6) });
    }
    save(state);
    track("dlg_arrive", { dest: ride.dest, evaluated, new_expr: fresh.length });

    // 着いてもすぐには切りかえない。会話を見返してから、ボタンでふりかえりへ進む
    const result = { evaluated, fresh, found, unlockedNow, turns: ride.judged.length };
    el.turn.hidden = true;
    el.hints.replaceChildren();
    el.status.textContent = "";
    const box = document.createElement("div");
    box.className = "dlg-arrived";
    box.append(h("p", ride.dest + "F に着きました。会話を見返してから、ふりかえりに進みましょう。"));
    const go = document.createElement("button");
    go.type = "button";
    go.className = "primary";
    go.textContent = "ふりかえりを見る";
    go.addEventListener("click", () => {
      box.remove();
      renderSummary(result);
      el.setup.hidden = false;
      renderSetup();
      el.summary.scrollIntoView({ block: "start", behavior: "smooth" });
    });
    box.append(go);
    el.status.after(box);
    go.focus({ preventScroll: true });
  }

  function li(text) {
    const x = document.createElement("li");
    x.textContent = text;
    return x;
  }
  function h(tag, text, cls) {
    const x = document.createElement(tag);
    x.textContent = text;
    if (cls) x.className = cls;
    return x;
  }

  function renderSummary(r) {
    const myLines = ride.turns.filter((t) => t.who === "me" && t.text !== "(silence)").map((t) => t.text);
    const frag = document.createDocumentFragment();
    frag.append(h("p", "到着しました：" + ride.dest + "F", "card-label"));
    if (r.unlockedNow) frag.append(h("p", "新しい階が開きました：" + r.unlockedNow + "F", "dlg-unlock"));
    if (r.unlockedNow && r.unlockedNow % 10 === 0) {
      frag.append(h("p", r.unlockedNow + "F に到達しました。今の会話を上達記録に残しました（このページの下）。", "note"));
    }
    const ul = document.createElement("ul");
    ul.className = "dlg-results";
    ul.append(li("評価できるやりとり：" + r.evaluated + " / " + r.turns));
    ul.append(li("新しい表現：" + (r.fresh.length ? r.fresh.join("、") : "なし")));
    if (ride.stuck) ul.append(li("詰まった回数：" + ride.stuck));
    if (ride.escapes) ul.append(li("逃げ道（聞き返し・時間かせぎ）を使えた回数：" + ride.escapes));
    r.found.forEach((f) => {
      const b = BUILDING.find((x) => x.id === f.id);
      if (b) ul.append(li("見つけた施設：" + b.floor + "F " + b.name + (f.detail ? "（" + b.detail + "）" : "")));
    });
    frag.append(ul);
    if (r.found.length || r.fresh.length) {
      frag.append(h("p", "見つけた施設はフロアマップに、新しい表現は表現帳に入りました（このページの下）。", "note"));
    }

    const actions = document.createElement("div");
    actions.className = "actions";
    const fb = document.createElement("button");
    fb.type = "button";
    fb.className = "ghost";
    fb.textContent = "AIに改善ポイントを聞く";
    fb.disabled = myLines.join(" ").length < 3;
    const out = document.createElement("div");
    const dialogue = ride.turns.map((t) => ({ who: t.who, text: t.text }));
    fb.addEventListener("click", () => askFeedback(myLines, dialogue, fb, out));
    const again = document.createElement("button");
    again.type = "button";
    again.className = "primary";
    again.textContent = "もう一度乗る";
    again.addEventListener("click", startRide);
    actions.append(again, fb);
    frag.append(actions, out);
    el.summary.replaceChildren(frag);
    el.summary.hidden = false;
  }

  // 会話のあとで、まとめて改善ポイントを聞く（いつものフィードバック API を使う）
  async function askFeedback(lines, dialogue, btn, out) {
    btn.disabled = true;
    out.replaceChildren(h("p", "AIが確認しています…", "note"));
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: lines.join("\n").slice(0, 1200), theme: "対話モード（エレベーターでの雑談）", level: 3, templates: [], dialogue })
      });
      if (!res.ok) { const e = new Error("feedback"); e.busy = res.status === 503; throw e; }
      const data = await res.json();
      const imps = Array.isArray(data.improvements) ? data.improvements : [];
      const frag = document.createDocumentFragment();
      frag.append(h("h3", "改善ポイント"));
      if (!imps.length) frag.append(h("p", "目立つ不自然さはありませんでした。", "muted"));
      imps.forEach((imp) => {
        const box = document.createElement("div");
        box.className = "improvement";
        box.append(h("p", String(imp.original || ""), "from"), h("p", String(imp.natural || ""), "to"), h("p", String(imp.reason || ""), "why"));
        frag.append(box);
      });
      if (imps.length) {
        let list = [];
        try { list = JSON.parse(localStorage.getItem(MISTAKES_KEY) || "[]"); } catch (e) { list = []; }
        imps.forEach((imp) => {
          if (!imp || !imp.original || !imp.natural || list.some((m) => m.original === imp.original)) return;
          list.push({ original: String(imp.original), natural: String(imp.natural), reason: String(imp.reason || ""), streak: 0 });
        });
        try { localStorage.setItem(MISTAKES_KEY, JSON.stringify(list.slice(-100))); } catch (e) { /* 保存できなくても続ける */ }
        frag.append(h("p", "改善ポイントは「違和感チェック → 自分のまちがい」に保存しました。", "muted"));
      }
      frag.append(h("p", "AIの指摘はまちがうこともあります。自分の感覚でも確かめてください。", "muted small"));
      out.replaceChildren(frag);
    } catch (e) {
      out.replaceChildren(h("p", e.busy
        ? "AI が混み合っています。少し待ってから、もう一度押してください。"
        : "改善ポイントを取得できませんでした。時間をおいてもう一度試してください。", "error"));
      btn.disabled = false;
    }
  }

  // ---------- はじめに ----------
  if (!ENDPOINT) {
    el.unavailable.hidden = false;
    el.start.disabled = true;
  }
  renderSetup();
})();
