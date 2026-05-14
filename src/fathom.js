// Thin Fathom API client.
// Docs reference: https://docs.fathom.video/api

const BASE = "https://api.fathom.ai/external/v1";

async function fathomGet(path, apiKey) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "X-Api-Key": apiKey, Accept: "application/json" },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Fathom GET ${path} failed: ${res.status} ${text}`);
  }
  return res.json();
}

export async function getCall(callId, apiKey) {
  return fathomGet(`/meetings/${callId}`, apiKey);
}

// Returns the transcript as a single string, with speaker labels.
export async function getTranscript(callId, apiKey) {
  const data = await fathomGet(`/meetings/${callId}/transcript`, apiKey);
  // The API typically returns an array of utterances; flatten into text.
  if (Array.isArray(data)) {
    return data
      .map((u) => `${u.speaker || "Speaker"}: ${u.text || u.transcript || ""}`)
      .join("\n");
  }
  if (typeof data?.transcript === "string") return data.transcript;
  if (Array.isArray(data?.utterances)) {
    return data.utterances
      .map((u) => `${u.speaker || "Speaker"}: ${u.text || ""}`)
      .join("\n");
  }
  return JSON.stringify(data);
}

// Fetches the recording stream (used to pipe into R2 / Simplero).
export async function getRecordingResponse(recordingUrl, apiKey) {
  const res = await fetch(recordingUrl, {
    headers: { "X-Api-Key": apiKey },
  });
  if (!res.ok) {
    throw new Error(`Fathom recording fetch failed: ${res.status}`);
  }
  return res;
}
