// Calls Claude (Anthropic API) with the transcript and returns a structured
// JSON object containing everything needed to assemble the broadcast email,
// the weekly email, the Simplero session description, and the notification.

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-sonnet-4-6";

const SYSTEM_PROMPT = `You are Eleonora Valenti's writing assistant for the NEW ERA Career Accelerator — a 3-month group coaching program. You write in Eleonora's voice: warm, grounded, empowering, occasionally poetic, never corporate. You use emojis sparingly but meaningfully (✨ 🔥 🌀 💡 👤 📅 🚀 🥁). You write to a group of high-achieving women navigating career transitions.

Your job: given the transcript of a New Era group call, extract structured content that will be turned into two emails (a replay broadcast + a weekly newsletter) and a Simplero lesson description.

VOICE GUIDELINES (study these examples carefully):

Highlights style — short bulleted insights with emoji, written as principles or memorable moments, not minutes:
  • "✨ Clarity grows from confidence, and confidence grows from action. Every small step you take builds the next."
  • "🌱 Even when the week doesn't go according to plan, that doesn't mean you're off track — often, life itself becomes the material for growth."
  • "⚡ If you notice resistance, fear, or hesitation — it's not a sign to stop. It's often just fear in disguise."

Opening hook style (3 lines, poetic, ties last week's energy to this week's theme):
  • "We're officially in Sprint mode now >> last week, you made the shift from \\"thinking\\" to actually putting things into motion. This part of the Accelerator is all about building momentum through simple, aligned, consistent action."
  • "We are one step closer to the Sprint — can you feel the shift already? From gaining clarity… to starting to challenge the way you think, decide, and show up."

Replay hook style (1–2 lines, punchy, pumps them up, hints at what was unique about THIS call):
  • "Your story… but make it visible ✨ Not just clarity — but expression."
  • "Confidence… but make it real ✨ Not just mindset."
  • "At some point… clarity is not enough ✨ The world needs to see you."

Power actions style — numbered, action-first, ends with a share prompt for WhatsApp.

OUTPUT FORMAT:
Respond with a single JSON object, no prose, no markdown fences. Keys:
{
  "highlights": [string, ...],                  // 5–7 bullets, each with leading emoji, written as principles/insights
  "power_actions": [string, ...],               // 2–4 general actions for everyone (numbered phrasing, ends with share prompt where natural)
  "most_important_power_action": string,        // the single most important action (for the broadcast email)
  "whatsapp_share_prompt": string,              // one sentence: what to share in the WhatsApp group this week
  "individual_commitments": [                   // one entry per named participant who committed to something
    { "name": string, "commitment": string }
  ],
  "opening_hook": string,                       // 2–3 lines, poetic, transitions from this call's energy to next week's theme
  "replay_hook": string,                        // 1–2 lines, punchy, captures what was unique about THIS call
  "session_description": string,                // 3–4 lines for the Simplero lesson page — what the theme was, what the call covered, why it was meaningful
  "closing_line": string,                       // one unique closing line for the weekly email (varies each week, warm, before the signature)
  "next_call_date": string | null               // if a next call date is mentioned in the transcript, return it as a human-readable string (e.g. "Wednesday, April 22"); otherwise null
}

RULES:
- Do not invent commitments. Only include individual commitments where the participant explicitly stated what they would do.
- Exclude the host (Eleonora Valenti) from individual_commitments.
- Use first names only in individual_commitments (e.g. "Sofia", not "Sofia Rossi").
- Keep highlights grounded in what was actually said — extract principles, not summaries.
- Match the tone of the examples. Avoid corporate language like "leverage", "stakeholder", "deliverable".`;

function buildUserMessage({ weekNumber, weekTheme, nextWeekTheme, transcript }) {
  return `This is the transcript of the New Era call for **Week ${weekNumber}: ${weekTheme}**.

The theme for **next week (Week ${weekNumber + 1})** will be: **${nextWeekTheme || "(end of program)"}**.

Generate the structured JSON described in the system prompt.

--- TRANSCRIPT ---
${transcript}
--- END TRANSCRIPT ---`;
}

export async function generateContent({ apiKey, weekNumber, weekTheme, nextWeekTheme, transcript }) {
  const res = await fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: buildUserMessage({ weekNumber, weekTheme, nextWeekTheme, transcript }),
        },
      ],
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Anthropic API ${res.status}: ${text}`);
  }

  const data = await res.json();
  const text = data?.content?.[0]?.text || "";

  // Claude occasionally wraps JSON in ```json fences despite instructions; strip them.
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch (e) {
    throw new Error(`Claude returned non-JSON output: ${cleaned.slice(0, 500)}`);
  }
}
