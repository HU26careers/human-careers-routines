// Cloudflare Worker entry point.
//
// Flow:
//   1. Receive a Fathom webhook (POST /fathom-webhook).
//   2. Verify the signature against FATHOM_WEBHOOK_SECRET.
//   3. ACK Fathom immediately (204) and run the rest in the background via
//      ctx.waitUntil(), so the webhook doesn't time out while we process.
//   4. Parse week number from the call title -> look up curriculum.
//   5. Fetch the transcript from Fathom.
//   6. Send transcript + week context to Claude -> structured JSON.
//   7. Download the recording from Fathom -> stage in R2 -> upload to Simplero.
//   8. Create both the broadcast and the weekly email as drafts in Simplero.
//   9. Email Eleonora a notification with all the links + sanity-check info.

import { verifyFathomSignature } from "./webhook.js";
import { extractWeekNumber, getWeek } from "./curriculum.js";
import { getCall, getTranscript, getRecordingResponse } from "./fathom.js";
import { generateContent } from "./claude.js";
import { uploadAsset, createBroadcastDraft } from "./simplero.js";
import { sendEmail } from "./resend.js";
import {
  weeklyEmailSubject,
  broadcastSubject,
  weeklyEmailHtml,
  broadcastEmailHtml,
  notificationEmailHtml,
  sessionDescriptionHtml,
} from "./templates.js";

const FAKE_TRANSCRIPT = `Eleonora: Welcome everyone to Week 8 of New Era! Today we focus on Personal Brand and Positioning.
Sofia: I've been thinking about how to position myself after 10 years in finance. It feels scary but exciting.
Eleonora: That's exactly the energy we want. Your story is your brand. What makes you unique is not just your skills but your journey.
Maria: I realised this week that I've been hiding my creative side because I thought it wasn't professional enough.
Eleonora: That's such a powerful insight Maria. The most magnetic personal brands are the ones that integrate ALL of who you are.
Sofia: I'm going to update my LinkedIn this week and reach out to 3 people in my target industry.
Eleonora: Perfect Sofia. And remember — visibility is a practice, not a one-time event. See you all next week for Sprint 2!`;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return new Response("Fathom webhook handler is running.\n", { status: 200 });
    }

    // Full pipeline test (skips Fathom, uses fake transcript + no recording upload):
    // GET /test?week=8&token=YOUR_WEBHOOK_SECRET
    if (request.method === "GET" && url.pathname === "/test") {
      const token = url.searchParams.get("token");
      const week = parseInt(url.searchParams.get("week") || "8", 10);
      if (!token || token !== env.FATHOM_WEBHOOK_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }
      ctx.waitUntil(runTest(week, env).catch(async (err) => {
        console.error("Test failed:", err);
        await safeNotifyError(env, { test: true, week }, err).catch(() => {});
      }));
      return new Response(`Test started for Week ${week}. Check contact@humancareers.com in ~60 seconds.\n`, { status: 202 });
    }

    if (request.method !== "POST" || url.pathname !== "/fathom-webhook") {
      return new Response("Not found", { status: 404 });
    }

    const body = await request.text();
    const verification = await verifyFathomSignature(request, body, env.FATHOM_WEBHOOK_SECRET);
    if (!verification.ok) {
      return new Response(`Invalid signature: ${verification.reason}`, { status: 401 });
    }

    let event;
    try {
      event = JSON.parse(body);
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }

    const eventType = event?.type || event?.event;
    const isTranscriptReady =
      eventType === "transcript.ready" ||
      eventType === "transcript.created" ||
      eventType === "meeting.processed" ||
      eventType === "call.completed" ||
      eventType === "recording.ready" ||
      eventType === "meeting.ready";

    if (!isTranscriptReady) {
      return new Response(null, { status: 204 });
    }

    const data = event?.data || event;
    const title = data?.title || data?.name || "";
    if (!extractWeekNumber(title)) {
      return new Response(null, { status: 204 });
    }

    ctx.waitUntil(processCall(event, env).catch(async (err) => {
      console.error("processCall failed:", err);
      await safeNotifyError(env, event, err).catch(() => {});
    }));

    return new Response(null, { status: 202 });
  },
};

// Test run: uses a fake transcript, skips recording upload.
async function runTest(weekNumber, env) {
  const errors = [];
  const thisWeek = getWeek(weekNumber);
  const nextWeek = getWeek(weekNumber + 1);

  if (!thisWeek) throw new Error(`No curriculum data for week ${weekNumber}`);

  let content = null;
  try {
    content = await generateContent({
      apiKey: env.ANTHROPIC_API_KEY,
      weekNumber,
      weekTheme: thisWeek.theme,
      nextWeekTheme: nextWeek?.theme || null,
      transcript: FAKE_TRANSCRIPT,
    });
  } catch (e) {
    errors.push(`Claude generation failed: ${e.message}`);
  }

  errors.push("TEST MODE: recording upload skipped");
  const asset = { url: null, adminUrl: null };

  let broadcastDraft = { adminUrl: null };
  let weeklyDraft = { adminUrl: null };

  if (content) {
    try {
      broadcastDraft = await createBroadcastDraft({
        baseUrl: env.SIMPLERO_BASE_URL,
        apiKey: env.SIMPLERO_API_KEY,
        subject: `[TEST] ${broadcastSubject(weekNumber)}`,
        htmlBody: broadcastEmailHtml({
          weekNumber,
          replayHook: content.replay_hook,
          courseUrl: env.COURSE_URL,
          mostImportantPowerAction: content.most_important_power_action,
          whatsappSharePrompt: content.whatsapp_share_prompt,
        }),
      });
    } catch (e) {
      errors.push(`Broadcast draft failed: ${e.message}`);
    }

    if (nextWeek) {
      try {
        weeklyDraft = await createBroadcastDraft({
          baseUrl: env.SIMPLERO_BASE_URL,
          apiKey: env.SIMPLERO_API_KEY,
          subject: `[TEST] ${weeklyEmailSubject(weekNumber + 1, nextWeek.theme)}`,
          htmlBody: weeklyEmailHtml({
            weekNumber,
            nextWeekNumber: weekNumber + 1,
            nextWeekTheme: nextWeek.theme,
            nextWeekDescription: nextWeek.description,
            openingHook: content.opening_hook,
            highlights: content.highlights,
            powerActions: content.power_actions,
            individualCommitments: content.individual_commitments,
            nextCallDate: content.next_call_date,
            closingLine: content.closing_line,
          }),
        });
      } catch (e) {
        errors.push(`Weekly draft failed: ${e.message}`);
      }
    }
  }

  const sessionDescriptionPreview = content
    ? sessionDescriptionHtml({
        weekNumber,
        weekTheme: thisWeek.theme,
        sessionDescription: content.session_description,
        powerActions: content.power_actions,
      })
    : "";

  const notificationHtml =
    notificationEmailHtml({
      weekNumber,
      broadcastAdminUrl: broadcastDraft.adminUrl,
      weeklyAdminUrl: weeklyDraft.adminUrl,
      assetUrl: null,
      highlights: content?.highlights || [],
      individualCommitments: content?.individual_commitments || [],
      errors,
    }) +
    (sessionDescriptionPreview
      ? `<hr/><h3>Session description (paste into the Simplero lesson page):</h3>${sessionDescriptionPreview}`
      : "");

  await sendEmail({
    apiKey: env.RESEND_API_KEY,
    from: env.FROM_EMAIL,
    to: env.NOTIFICATION_EMAIL,
    subject: `[TEST] 🎙️ New Era Week ${weekNumber} — drafts ready`,
    html: notificationHtml,
  });
}

async function processCall(event, env) {
  const errors = [];
  const data = event?.data || event;
  const callId = data?.id || data?.meeting_id || data?.call_id;
  const title = data?.title || data?.name || "";
  const recordingUrl = data?.recording_url || data?.video_url || data?.recording?.url;

  if (!callId) throw new Error("Webhook payload has no call id");

  const weekNumber = extractWeekNumber(title);
  if (!weekNumber) throw new Error(`Could not parse week number from title: "${title}"`);

  const thisWeek = getWeek(weekNumber);
  const nextWeek = getWeek(weekNumber + 1);

  let transcript = "";
  try {
    transcript = await getTranscript(callId, env.FATHOM_API_KEY);
  } catch (e) {
    errors.push(`Transcript fetch failed: ${e.message}`);
  }

  let content = null;
  try {
    content = await generateContent({
      apiKey: env.ANTHROPIC_API_KEY,
      weekNumber,
      weekTheme: thisWeek?.theme || title,
      nextWeekTheme: nextWeek?.theme || null,
      transcript,
    });
  } catch (e) {
    errors.push(`Claude generation failed: ${e.message}`);
  }

  let asset = { url: null, adminUrl: null };
  if (recordingUrl) {
    try {
      const r2Key = `week-${weekNumber}-${callId}.mp4`;
      const recRes = await getRecordingResponse(recordingUrl, env.FATHOM_API_KEY);
      await env.RECORDINGS.put(r2Key, recRes.body, {
        httpMetadata: { contentType: recRes.headers.get("content-type") || "video/mp4" },
      });
      const staged = await env.RECORDINGS.get(r2Key);
      asset = await uploadAsset({
        baseUrl: env.SIMPLERO_BASE_URL,
        apiKey: env.SIMPLERO_API_KEY,
        filename: `New Era Week ${weekNumber} — ${thisWeek?.theme || ""}.mp4`,
        contentType: staged.httpMetadata?.contentType || "video/mp4",
        recordingStream: staged.body,
      });
      await env.RECORDINGS.delete(r2Key);
    } catch (e) {
      errors.push(`Recording upload failed: ${e.message}`);
    }
  } else {
    errors.push("No recording URL in webhook payload");
  }

  let broadcastDraft = { adminUrl: null };
  let weeklyDraft = { adminUrl: null };

  if (content) {
    try {
      broadcastDraft = await createBroadcastDraft({
        baseUrl: env.SIMPLERO_BASE_URL,
        apiKey: env.SIMPLERO_API_KEY,
        subject: broadcastSubject(weekNumber),
        htmlBody: broadcastEmailHtml({
          weekNumber,
          replayHook: content.replay_hook,
          courseUrl: env.COURSE_URL,
          mostImportantPowerAction: content.most_important_power_action,
          whatsappSharePrompt: content.whatsapp_share_prompt,
        }),
      });
    } catch (e) {
      errors.push(`Broadcast draft failed: ${e.message}`);
    }

    if (nextWeek) {
      try {
        weeklyDraft = await createBroadcastDraft({
          baseUrl: env.SIMPLERO_BASE_URL,
          apiKey: env.SIMPLERO_API_KEY,
          subject: weeklyEmailSubject(weekNumber + 1, nextWeek.theme),
          htmlBody: weeklyEmailHtml({
            weekNumber,
            nextWeekNumber: weekNumber + 1,
            nextWeekTheme: nextWeek.theme,
            nextWeekDescription: nextWeek.description,
            openingHook: content.opening_hook,
            highlights: content.highlights,
            powerActions: content.power_actions,
            individualCommitments: content.individual_commitments,
            nextCallDate: content.next_call_date,
            closingLine: content.closing_line,
          }),
        });
      } catch (e) {
        errors.push(`Weekly email draft failed: ${e.message}`);
      }
    }
  }

  const sessionDescriptionPreview = content
    ? sessionDescriptionHtml({
        weekNumber,
        weekTheme: thisWeek?.theme || "",
        sessionDescription: content.session_description,
        powerActions: content.power_actions,
      })
    : "";

  const notificationHtml =
    notificationEmailHtml({
      weekNumber,
      broadcastAdminUrl: broadcastDraft.adminUrl,
      weeklyAdminUrl: weeklyDraft.adminUrl,
      assetUrl: asset.adminUrl || asset.url,
      highlights: content?.highlights || [],
      individualCommitments: content?.individual_commitments || [],
      errors,
    }) +
    (sessionDescriptionPreview
      ? `<hr/><h3>Session description (paste into the Simplero lesson page):</h3>${sessionDescriptionPreview}`
      : "");

  await sendEmail({
    apiKey: env.RESEND_API_KEY,
    from: env.FROM_EMAIL,
    to: env.NOTIFICATION_EMAIL,
    subject: `🎙️ New Era Week ${weekNumber} — drafts ready`,
    html: notificationHtml,
  });
}

async function safeNotifyError(env, event, err) {
  const html = `
<h2>⚠️ Fathom webhook processing failed</h2>
<p><strong>Error:</strong> ${String(err?.message || err)}</p>
<pre style="background:#f4f4f4;padding:12px;border-radius:6px;">${
    JSON.stringify(event, null, 2).slice(0, 4000)
  }</pre>
`;
  await sendEmail({
    apiKey: env.RESEND_API_KEY,
    from: env.FROM_EMAIL,
    to: env.NOTIFICATION_EMAIL,
    subject: "⚠️ New Era webhook handler error",
    html,
  });
}
