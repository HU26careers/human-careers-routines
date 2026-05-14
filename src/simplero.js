// Simplero API client. Simplero's REST API uses token auth via the
// `X-Simplero-Api-Token` header. Endpoints used here:
//   POST /api/v1/assets        — upload a file (multipart)
//   POST /api/v1/broadcasts    — create a draft broadcast
//
// Note: Simplero's API surface can vary by account. If endpoints differ
// from what's coded here, only the small helpers below need to be adjusted.

function authHeaders(apiKey, extra = {}) {
  return {
    "X-Simplero-Api-Token": apiKey,
    Accept: "application/json",
    ...extra,
  };
}

// Upload a recording to Simplero as an asset.
// `recordingStream` is a ReadableStream or Response body.
// Returns { id, url } of the created asset.
export async function uploadAsset({ baseUrl, apiKey, filename, contentType, recordingStream, byteLength }) {
  // Streaming multipart in Workers is awkward, so we build the body as a
  // single Blob. This requires the recording to fit in memory (R2 acts as
  // an overflow buffer in the main flow).
  const buf = await new Response(recordingStream).arrayBuffer();

  const form = new FormData();
  form.append("asset[file]", new Blob([buf], { type: contentType }), filename);
  form.append("asset[name]", filename);

  const res = await fetch(`${baseUrl}/api/v1/assets`, {
    method: "POST",
    headers: authHeaders(apiKey),
    body: form,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Simplero asset upload failed: ${res.status} ${text}`);
  }

  const data = await res.json();
  return {
    id: data?.asset?.id || data?.id,
    url: data?.asset?.url || data?.url,
    adminUrl: data?.asset?.admin_url || data?.admin_url,
  };
}

// Create a draft broadcast in Simplero.
// Returns { id, adminUrl }.
export async function createBroadcastDraft({ baseUrl, apiKey, subject, htmlBody, listId }) {
  const payload = {
    broadcast: {
      subject,
      body_html: htmlBody,
      status: "draft",
      ...(listId ? { list_id: listId } : {}),
    },
  };

  const res = await fetch(`${baseUrl}/api/v1/broadcasts`, {
    method: "POST",
    headers: authHeaders(apiKey, { "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Simplero broadcast create failed: ${res.status} ${text}`);
  }

  const data = await res.json();
  const id = data?.broadcast?.id || data?.id;
  return {
    id,
    adminUrl: data?.broadcast?.admin_url || `${baseUrl}/admin/broadcasts/${id}/edit`,
  };
}
