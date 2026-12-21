export async function verifiedLedger(bytes, expected) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(hash), b =>
    b.toString(16).padStart(2, "0")
  ).join("");
  if (hex !== expected) throw new Error("SHA-256 mismatch");
  return new TextDecoder().decode(bytes);
}
