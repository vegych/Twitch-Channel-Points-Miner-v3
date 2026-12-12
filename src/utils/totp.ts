// Standard RFC 6238 TOTP (Time-based One-Time Password) & Base32 implementation

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/**
 * Decodes a Base32 string (RFC 4648) into a Uint8Array of bytes.
 */
export function base32Decode(base32: string): Uint8Array {
  const cleaned = base32.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = "";
  for (let i = 0; i < cleaned.length; i++) {
    const val = BASE32_ALPHABET.indexOf(cleaned.charAt(i));
    if (val === -1) continue;
    bits += val.toString(2).padStart(5, "0");
  }
  const bytes = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(bits.slice(i * 8, (i + 1) * 8), 2);
  }
  return bytes;
}

/**
 * Generates a random Base32 secret for TOTP (default 16 chars = 80 bits).
 */
export function generateBase32Secret(length = 16): string {
  let result = "";
  const randomBytes = new Uint8Array(length);
  if (typeof window !== "undefined" && window.crypto) {
    window.crypto.getRandomValues(randomBytes);
  } else {
    for (let i = 0; i < length; i++) randomBytes[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < length; i++) {
    result += BASE32_ALPHABET[randomBytes[i] % BASE32_ALPHABET.length];
  }
  return result;
}

/**
 * Calculates current seconds remaining in the 30-second TOTP window.
 */
export function getTotpSecondsRemaining(): number {
  const epochSec = Math.floor(Date.now() / 1000);
  return 30 - (epochSec % 30);
}

/**
 * Generates standard RFC 6238 6-digit TOTP code using Web Crypto API HMAC-SHA1.
 */
export async function generateTotp(secretBase32: string, timeOffsetSteps = 0): Promise<string> {
  const keyBytes = base32Decode(secretBase32);
  if (keyBytes.length === 0) return "000000";

  const cryptoObj = typeof window !== "undefined" && window.crypto ? window.crypto : (globalThis as any).crypto;
  if (!cryptoObj || !cryptoObj.subtle) {
    throw new Error("Web Crypto API (crypto.subtle) is not available.");
  }

  const cryptoKey = await cryptoObj.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: { name: "SHA-1" } },
    false,
    ["sign"]
  );

  const epochSec = Math.floor(Date.now() / 1000);
  const step = Math.floor(epochSec / 30) + timeOffsetSteps;

  const msg = new ArrayBuffer(8);
  const dataView = new DataView(msg);
  dataView.setBigUint64(0, BigInt(step), false); // Big-endian 64-bit int

  const signature = await cryptoObj.subtle.sign("HMAC", cryptoKey, msg);
  const hmac = new Uint8Array(signature);

  // RFC 4226 Dynamic Truncation
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binary % 1000000;
  return otp.toString().padStart(6, "0");
}

/**
 * Verifies if user entered code matches TOTP within window (default +/- 1 step = +/- 30s drift).
 */
export async function verifyTotp(
  inputCode: string,
  secretBase32: string,
  windowSteps = 1
): Promise<boolean> {
  const cleanInput = inputCode.trim().replace(/\s/g, "");
  if (!cleanInput || cleanInput.length !== 6 || !/^\d{6}$/.test(cleanInput)) {
    return false;
  }

  // Check current step first (0), then -1, +1, etc.
  const stepsToCheck = [0];
  for (let i = 1; i <= windowSteps; i++) {
    stepsToCheck.push(-i);
    stepsToCheck.push(i);
  }

  for (const step of stepsToCheck) {
    try {
      const expected = await generateTotp(secretBase32, step);
      if (expected === cleanInput) {
        return true;
      }
    } catch {
      // ignore step errors
    }
  }

  return false;
}

/**
 * Returns standard otpauth URI for QR code generation.
 */
export function getOtpauthUri(
  secretBase32: string,
  accountName = "admin",
  issuer = "TwitchMiner"
): string {
  const cleanSecret = secretBase32.trim().toUpperCase().replace(/[^A-Z2-7]/g, "");
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(
    accountName
  )}?secret=${cleanSecret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
