// frontend/src/pinata.js
// Client-side helper to upload one file to Pinata.
// WARNING: This sends your Pinata credentials to the browser. Use only for local/dev demos.
// Put credentials into frontend/.env as VITE_PINATA_JWT (preferred) or VITE_PINATA_KEY & VITE_PINATA_SECRET (fallback).

export async function uploadToPinata(file, { timeout = 90000 } = {}) {
  if (!file) throw new Error("No file provided");

  // Vite exposes VITE_* as import.meta.env.VITE_*
  const JWT = import.meta.env.VITE_PINATA_JWT;
  const KEY = import.meta.env.VITE_PINATA_KEY;
  const SECRET = import.meta.env.VITE_PINATA_SECRET;

  if (!JWT && !(KEY && SECRET)) {
    throw new Error(
      "Pinata credentials missing. Add VITE_PINATA_JWT or VITE_PINATA_KEY & VITE_PINATA_SECRET to frontend/.env"
    );
  }

  const url = "https://api.pinata.cloud/pinning/pinFileToIPFS";
  const formData = new FormData();
  formData.append("file", file);

  // Add optional metadata so uploads are easier to find in Pinata UI
  formData.append(
    "pinataMetadata",
    JSON.stringify({ name: file.name || "upload", keyvalues: { uploadedFrom: "frontend" } })
  );

  const headers = {};
  if (JWT) {
    headers["Authorization"] = `Bearer ${JWT}`;
  } else {
    // legacy api key/secret headers
    headers["pinata_api_key"] = KEY;
    headers["pinata_secret_api_key"] = SECRET;
  }

  // AbortController for timeout
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);

  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers,
      body: formData,
      signal: controller.signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw new Error("Pinata upload timed out");
    throw new Error("Network error while uploading to Pinata: " + (err.message || err));
  } finally {
    clearTimeout(id);
  }

  if (!res.ok) {
    let body = "";
    try {
      body = await res.text();
    } catch {}
    throw new Error(`Pinata upload failed: ${res.status} ${res.statusText} ${body || ""}`);
  }

  let data;
  try {
    data = await res.json();
  } catch (err) {
    throw new Error("Pinata returned invalid JSON: " + (err.message || err));
  }

  const cid = data?.IpfsHash || data?.Hash || data?.id || null;
  if (!cid) {
    throw new Error("Pinata response did not include an IpfsHash. Response: " + JSON.stringify(data));
  }

  return cid;
}
