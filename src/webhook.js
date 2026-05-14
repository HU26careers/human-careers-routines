// HMAC-SHA256 signature verification for Fathom webhooks.
// Fathom uses the same Standard Webhooks convention as Stripe / Svix:
// the signed payload is `${id}.${timestamp}.${body}` and the header carries
// one or more `v1,<base64-sig>` entries.

const encoder = new TextEncoder();

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

async function hmacBase64(secret, message) {
  const keyBytes = encoder.encode(secret);
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  // Base64-encode the signature.
  let binary = "";
  const bytes = new Uint8Array(sig);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

// The webhook secret comes in as `whsec_<base64>`. Strip the prefix and
// decode the base64 to get the actual signing key bytes.
function parseSecret(rawSecret) {
  const stripped = rawSecret.startsWith("whsec_") ? rawSecret.slice(6) : rawSecret;
  // The decoded bytes are the signing key; convert to a binary string so
  // TextEncoder treats them as raw octets when we re-encode in hmacBase64.
  try {
    const binary = atob(stripped);
    return binary;
  } catch {
    // If it isn't base64, fall back to using the string as-is.
    return stripped;
  }
}

export async function verifyFathomSignature(request, body, secret) {
  const id = request.headers.get("webhook-id");
  const timestamp = request.headers.get("webhook-timestamp");
  const signatureHeader = request.headers.get("webhook-signature");

  if (!id || !timestamp || !signatureHeader) {
    return { ok: false, reason: "missing webhook headers" };
  }

  // Reject events older than 5 minutes to prevent replay attacks.
  const ts = parseInt(timestamp, 10);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) {
    return { ok: false, reason: "stale timestamp" };
  }

  const signingKey = parseSecret(secret);
  const expected = await hmacBase64(signingKey, `${id}.${timestamp}.${body}`);

  // The header can contain multiple space-separated `vN,<sig>` pairs.
  const candidates = signatureHeader
    .split(" ")
    .map((s) => s.split(",")[1])
    .filter(Boolean);

  const matched = candidates.some((sig) => timingSafeEqual(sig, expected));
  return matched ? { ok: true } : { ok: false, reason: "signature mismatch" };
}
