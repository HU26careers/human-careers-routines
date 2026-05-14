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

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return new Response("Fathom webhook handler is running.\n", { status: 200 });
    }

    // List recent Fathom calls to find the correct API ID:
    // GET /list-calls?token=YOUR_WEBHOOK_SECRET
    if (request.method === "GET" && url.pathname === "/list-calls") {
      const token = url.searchParams.get("token");
      if (!token || token !== env.FATHOM_WEBHOOK_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }
      const res = await fetch("https://api.fathom.ai/external/v1/meetings?limit=20", {
        headers: { "X-Api-Key": env.FATHOM_API_KEY, Accept: "application/json" },
      });
      const data = await res.json();
      const calls = (data?.data || data || []).map((c) => ({
        id: c.id,
        title: c.title || c.name,
        date: c.created_at || c.started_at,
      }));
      return new Response(JSON.stringify(calls, null, 2), {
        headers: { "content-type": "application/json" },
      });
    }

    // Manual trigger for testing: GET /trigger?callId=XXX&token=YOUR_WEBHOOK_SECRET
    if (request.method === "GET" && url.pathname === "/trigger") {
      const token = url.searchParams.get("token");
      const callId = url.searchParams.get("callId");
      if (!token || token !== env.FATHOM_WEBHOOK_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }
      if (!callId) {
        return new Response("Missing callId", { status: 400 });
      }
      let callData;
      try {
        callData = await getCall(callId, env.FATHOM_API_KEY);
      } catch (e) {
        return new Response(`Failed to fetch call: ${e.message}`, { status: 502 });
      }
      const title = callData?.title || callData?.name || "";
      if (!extractWeekNumber(title)) {
        return new Response(`Call title "${title}" doesn't look like a New Era call (no week number found).`, { status: 422 });
      }
      const syntheticEvent = { type: "transcript.ready", data: callData };
      ctx.waitUntil(processCall(syntheticEvent, env).catch(async (err) => {
        console.error("processCall failed:", err);
        await safeNotifyError(env, syntheticEvent, err).catch(() => {});
      }));
      return new Response(`Processing started for "${title}" (Week ${extractWeekNumber(title)}). Check contact@humancareers.com for the notification email.\n`, { status: 202 });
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

async function processCall(event, env) {
  const errors = [];
  const data = event?.data || event;
  const callId = data?.id || data?.meeting_id || data?.call_id;
  const title = data?.title || data?.name || "";
  const recordingUrl = data?.recording_url || data?.video_url || data?.recording?.url;

  if (!callId) throw new Error("Webhook payload has no call id");

  const weekNumber = extractWeekNumber(title);
  if (!weekNumber) {
    throw new Error(`Could not parse week number from title: "${title}"`);
  }

  const thisWeek = getWeek(weekNumber);
  const nextWeek = getWeek(weekNumber + 1);

  // 1. Pull transcript.
  let transcript = "";
  try {
    transcript = await getTranscript(callId, env.FATHOM_API_KEY);
  } catch (e) {
    errors.push(`Transcript fetch failed: ${e.message}`);
  }

  // 2. Generate structured content with Claude.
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

  // 3. Stage recording in R2, then upload to Simplero.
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

  // 4. Build & create the two Simplero broadcast drafts.
  let broadcastDraft = { adminUrl: null };
  let weeklyDraft = { adminUrl: null };

  if (content) {
    try {
      const broadcastHtml = broadcastEmailHtml({
        weekNumber,
        replayHook: content.replay_hook,
        courseUrl: env.COURSE_URL,
        mostImportantPowerAction: content.most_important_power_action,
        whatsappSharePrompt: content.whatsapp_share_prompt,
      });
      broadcastDraft = await createBroadcastDraft({
        baseUrl: env.SIMPLERO_BASE_URL,
        apiKey: env.SIMPLERO_API_KEY,
        subject: broadcastSubject(weekNumber),
        htmlBody: broadcastHtml,
      });
    } catch (e) {
      errors.push(`Broadcast draft failed: ${e.message}`);
    }

    if (nextWeek) {
      try {
        const weeklyHtml = weeklyEmailHtml({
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
        });
        weeklyDraft = await createBroadcastDraft({
          baseUrl: env.SIMPLERO_BASE_URL,
          apiKey: env.SIMPLERO_API_KEY,
          subject: weeklyEmailSubject(weekNumber + 1, nextWeek.theme),
          htmlBody: weeklyHtml,
        });
      } catch (e) {
        errors.push(`Weekly email draft failed: ${e.message}`);
      }
    }
  }

  // 5. Session description for the Simplero lesson page.
  const sessionDescriptionPreview = content
    ? sessionDescriptionHtml({
        weekNumber,
        weekTheme: thisWeek?.theme || "",
        sessionDescription: content.session_description,
        powerActions: content.power_actions,
      })
    : "";

  // 6. Notify Eleonora.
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
