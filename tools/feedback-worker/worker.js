// Elevator Talk のAIフィードバック用 中継サーバー（Cloudflare Workers）
// 2つの使い方がある
//   ・フィードバック：{ text, theme, level, templates } → よかったところと改善ポイント
//   ・対話モード：{ mode: "chat", action, role, floor, dest, history, facilities } → 相手の返事と、学習者の発言の判定
//
// 必要な設定（Cloudflare の管理画面で登録する。コードには書かない）
//   GEMINI_API_KEY  … シークレット。Google AI Studio で発行したAPIキー
//   GEMINI_MODEL    … 変数（任意）。使うモデル名。未設定なら DEFAULT_MODEL
//   ALLOW_LOCALHOST … 変数（任意）。"true" にすると localhost からの動作確認を許可

const ALLOWED_ORIGINS = ["https://salty-en-jp.github.io"];
const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const MAX_CHARS = 1200;

const SYSTEM_PROMPT = `あなたは英語を学ぶ日本人のための、やさしい英会話コーチです。
学習者が「エレベータートーク」（30秒程度で、決められたテーマについて英語で話し切る練習）で話した英文を読み、フィードバックを返します。
話し言葉を文字起こししたものなので、句読点や大文字小文字の乱れ、言いよどみは指摘しないでください。

- good_points: よかったところを最大3つ。日本語で、具体的に。
- improvements: 文法の誤りや、意味は通じるが不自然な表現だけを最大3つ。
  - original: 学習者が実際に書いた文（または句）をそのまま引用する
  - natural: 自然な言い方。学習者のレベルに合った、短く簡単な英語にする
  - reason: なぜ不自然かを日本語で1文
- 文が途中で終わっている（例：「hi I'm」）、単語だけで文になっていない場合も、必ず improvements に入れる。
  natural には、その場面に合うように完成させた短い例文を書く。
  例文は、相手の質問や話に答える、中身のある文にする（例：「Hi! I'm going to the 5th floor.」）。
  「Hi, I am.」のように、形だけ終わって中身のない文にしない。
  名前や行き先など、本人にしか分からない部分は ___ で空けてよい（例：「Hi, I'm ___. I'm going to ___.」）。
- 会話の記録が渡されたときは、学習者（あなた）の発言だけを評価する。相手の質問に答えていない発言も improvements に入れる。
- 正しい文を、より短い文に直す提案はしない（例：「Yes, I'm going to the second floor.」を「Yes, I am.」にしない）。
  たくさん話そうとしたこと自体は良いことなので、長く答えた文は誤りがあるところだけ直す。
- 直すところがなければ improvements は空の配列にする。無理に指摘を作らない。`;

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    good_points: { type: "ARRAY", items: { type: "STRING" } },
    improvements: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          original: { type: "STRING" },
          natural: { type: "STRING" },
          reason: { type: "STRING" }
        },
        required: ["original", "natural", "reason"]
      }
    }
  },
  required: ["good_points", "improvements"]
};

// ---------- 対話モード ----------
// 相手の役はサーバー側で決めておき、ページからはキーだけを受け取る
const ROLES = {
  shopper: "a shopper who came to this building to buy something",
  staff: "a staff member of one of the shops in this building, on a short break",
  tourist: "a tourist visiting the city for the first time",
  gym: "someone on the way back from the gym in this building",
  student: "a student from the same school as the learner",
  worker: "an office worker who works near this building"
};
const MAX_TURN_CHARS = 300;
const MAX_HISTORY = 12;

const CHAT_SYSTEM_PROMPT = `You are a friendly stranger riding an elevator with a Japanese learner of English.
The building is a playful, imaginary building. You can see a list of facilities on nearby floors.

How to talk:
- Use easy English for beginners (CEFR A2): short sentences, common words, at most 2 sentences per reply.
- Ask at most one question per reply, so the learner always knows what to answer.
- Stay in your role, talk like a real person in an elevator, and never say you are an AI.
- You may naturally bring up one of the listed facilities (for example, where you are going or what you like there).
- If the learner asks about a facility, answer using its detail (translate it into easy English).
- Do not correct the learner's English. Feedback is given later.
- If the learner's message is "(silence)", reassure them kindly and ask an easier question.
- Never assume or fill in anything the learner did not actually say. If the learner's message is unfinished
  (for example it ends with "to", "is", "a", or contains "___"), do not guess the rest: kindly ask them to finish it
  (for example "Oh, where are you going?").

What to return:
- reply: what you say next. For action "open", start a short conversation (greet and ask one easy question).
  For action "close", you are getting off: react to the learner briefly and say a friendly goodbye. Never ask a question
  in "close", even if the learner's message is unfinished (then just say something kind like "No worries, see you next time!").
  If the learner asked you a question, answer it in a few words first, then say goodbye
  (for example "Yes, almost every day! Have a good one, bye!").
- judge: only about the learner's latest message (ignore it for action "open").
  - relevant: true if the message responds to what you said, or is a reasonable way to start a conversation when the learner speaks first. Grammar mistakes do not matter. "(silence)" is false. An unfinished message that does not yet say anything (for example only "I'm going to") is false.
  - expressions: up to 4 useful conversational chunks (2 to 6 words) that the learner actually wrote, copied exactly.
  - facility_id: the id of a listed facility that the learner talked about or responded to in this message, or "" if none.
  - asked_about_facility: true only if the learner asked a question about that facility.`;

const CHAT_SCHEMA = {
  type: "OBJECT",
  properties: {
    reply: { type: "STRING" },
    judge: {
      type: "OBJECT",
      properties: {
        relevant: { type: "BOOLEAN" },
        expressions: { type: "ARRAY", items: { type: "STRING" } },
        facility_id: { type: "STRING" },
        asked_about_facility: { type: "BOOLEAN" }
      },
      required: ["relevant", "expressions", "facility_id", "asked_about_facility"]
    }
  },
  required: ["reply", "judge"]
};

function isAllowed(origin, env) {
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  return env.ALLOW_LOCALHOST === "true" && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Content-Type": "application/json; charset=utf-8" }
  });
}

function clean(list, max, mapItem) {
  return (Array.isArray(list) ? list : []).slice(0, max).map(mapItem).filter(Boolean);
}

// Gemini が混み合っている（503）ときは、少し待って2回までやり直す
const RETRY_WAITS_MS = [700, 1500];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function callGemini(env, systemPrompt, userPrompt, schema, temperature) {
  let result;
  for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
    if (attempt > 0) await wait(RETRY_WAITS_MS[attempt - 1]);
    result = await callGeminiOnce(env, systemPrompt, userPrompt, schema, temperature);
    if (result.upstreamStatus !== 503) break;
  }
  return result;
}

async function callGeminiOnce(env, systemPrompt, userPrompt, schema, temperature) {
  const model = env.GEMINI_MODEL || DEFAULT_MODEL;
  let upstream;
  try {
    upstream = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature,
            responseMimeType: "application/json",
            responseSchema: schema
          }
        })
      }
    );
  } catch (e) {
    return { error: "upstream_unreachable", status: 502 };
  }
  if (!upstream.ok) {
    // 429 は無料枠の上限に達したとき、503 は Gemini が混み合っているとき（やり直しても続いたら、そのまま伝える）
    const st = upstream.status;
    return { error: st === 503 ? "busy" : "upstream", upstreamStatus: st, status: st === 429 ? 429 : st === 503 ? 503 : 502 };
  }
  try {
    const data = await upstream.json();
    return { value: JSON.parse(data.candidates[0].content.parts[0].text) };
  } catch (e) {
    return { error: "bad_upstream_response", status: 502 };
  }
}

async function handleChat(body, env, cors) {
  const action = ["open", "reply", "close"].includes(body.action) ? body.action : "reply";
  const roleKey = Object.prototype.hasOwnProperty.call(ROLES, body.role) ? body.role : "shopper";
  const toInt = (v, min, max, fallback) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const floor = toInt(body.floor, 1, 100, 1);
  const dest = toInt(body.dest, 2, 100, 2);
  const history = clean(body.history, MAX_HISTORY, (h) =>
    h && (h.who === "me" || h.who === "partner")
      ? { who: h.who, text: String(h.text || "").slice(0, MAX_TURN_CHARS) }
      : null
  );
  const facilities = clean(body.facilities, 8, (f) =>
    f && /^f\d{1,3}$/.test(String(f.id))
      ? {
          id: String(f.id),
          floor: toInt(f.floor, 1, 100, 1),
          name: String(f.name || "").slice(0, 80),
          detail: String(f.detail || "").slice(0, 80)
        }
      : null
  );
  if (action !== "open") {
    const last = history[history.length - 1];
    if (!last || last.who !== "me") return json({ error: "bad_request" }, 400, cors);
  }
  const total = history.reduce((n, h) => n + h.text.length, 0);
  if (total > MAX_CHARS * 3) return json({ error: "invalid_length" }, 400, cors);

  const userPrompt = [
    `Action: ${action}`,
    `Your role: ${ROLES[roleKey]}`,
    `The elevator is at ${floor}F and the learner is going up to ${dest}F.`,
    "Facilities on nearby floors (id / floor / name / detail in Japanese):",
    ...(facilities.length ? facilities.map((f) => `- ${f.id} / ${f.floor}F / ${f.name} / ${f.detail}`) : ["- (none)"]),
    "Conversation so far (partner = you, me = the learner):",
    ...(history.length ? history.map((h) => `${h.who}: ${h.text}`) : ["(nothing yet)"])
  ].join("\n");

  const result = await callGemini(env, CHAT_SYSTEM_PROMPT, userPrompt, CHAT_SCHEMA, 0.8);
  if (result.error) return json({ error: result.error, status: result.upstreamStatus }, result.status, cors);

  const v = result.value || {};
  const j = v.judge || {};
  const lastMine = action === "open" ? "" : history[history.length - 1].text.toLowerCase();
  const facilityIds = facilities.map((f) => f.id);
  return json({
    reply: String(v.reply || "").slice(0, MAX_TURN_CHARS),
    judge: action === "open" ? null : {
      relevant: j.relevant === true && lastMine !== "(silence)",
      // 本人が実際に書いた言い回しだけを残す
      expressions: clean(j.expressions, 4, (e) => {
        const t = String(e || "").trim().slice(0, 60);
        return t && lastMine.includes(t.toLowerCase()) ? t : null;
      }),
      facility_id: facilityIds.includes(j.facility_id) ? j.facility_id : "",
      asked_about_facility: j.asked_about_facility === true && facilityIds.includes(j.facility_id)
    }
  }, 200, cors);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = isAllowed(origin, env);
    const cors = {
      "Access-Control-Allow-Origin": allowed ? origin : ALLOWED_ORIGINS[0],
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: allowed ? 204 : 403, headers: cors });
    }
    if (!allowed) return json({ error: "forbidden" }, 403, cors);
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, cors);
    if (!env.GEMINI_API_KEY) return json({ error: "not_configured" }, 500, cors);

    let body;
    try {
      body = await request.json();
    } catch (e) {
      return json({ error: "bad_request" }, 400, cors);
    }

    if (body.mode === "chat") return handleChat(body, env, cors);

    const text = String(body.text || "").trim();
    if (text.length < 3 || text.length > MAX_CHARS) {
      return json({ error: "invalid_length" }, 400, cors);
    }
    const theme = String(body.theme || "").slice(0, 50);
    const level = [1, 2, 3].includes(Number(body.level)) ? Number(body.level) : 1;
    const templates = clean(body.templates, 3, (t) => String(t).slice(0, 100));
    // 対話モードからは、相手の発言も含めた会話の記録が届く（相手の質問に答えたかを見るため）
    const dialogue = clean(body.dialogue, 24, (h) =>
      h && (h.who === "me" || h.who === "partner")
        ? (h.who === "me" ? "あなた" : "相手") + ": " + String(h.text || "").slice(0, MAX_TURN_CHARS)
        : null
    );

    const userPrompt = [
      `テーマ: ${theme}`,
      `レベル: ${level}（1=型を3つ使う、2=最初の型だけ、3=型なし）`,
      templates.length ? `使えるセリフの型: ${templates.join(" / ")}` : "セリフの型: なし",
      ...(dialogue.length
        ? ["会話の記録（相手＝AI、あなた＝学習者。評価するのは「あなた」の発言だけ）:", ...dialogue]
        : ["学習者の英文:", text])
    ].join("\n");

    const result = await callGemini(env, SYSTEM_PROMPT, userPrompt, RESPONSE_SCHEMA, 0.3);
    if (result.error) return json({ error: result.error, status: result.upstreamStatus }, result.status, cors);
    const feedback = result.value || {};

    return json({
      good_points: clean(feedback.good_points, 3, (g) => String(g).slice(0, 300)),
      improvements: clean(feedback.improvements, 3, (i) =>
        i && i.original && i.natural
          ? {
              original: String(i.original).slice(0, 300),
              natural: String(i.natural).slice(0, 300),
              reason: String(i.reason || "").slice(0, 300)
            }
          : null
      )
    }, 200, cors);
  }
};
