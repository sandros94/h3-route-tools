import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(argon2);

/** OWASP's minimum for Argon2id: 19 MiB of memory, two passes, one lane. */
const PARAMETERS = { memory: 19_456, passes: 2, parallelism: 1, tagLength: 32 };

const ENCODED_PARAMETERS = `m=${PARAMETERS.memory},t=${PARAMETERS.passes},p=${PARAMETERS.parallelism}`;

const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([\w+/]+)\$([\w+/]+)$/;

/**
 * Hashes a password with Argon2id and a random salt, as a PHC string that carries its
 * parameters, such as `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`.
 */
export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(16);
  const tag = await derive("argon2id", { ...PARAMETERS, message: password, nonce });

  return `$argon2id$v=19$${ENCODED_PARAMETERS}$${encodeBase64(nonce)}$${encodeBase64(tag)}`;
}

/** Whether a password matches a hash of {@link hashPassword}, compared in constant time. */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const match = PHC.exec(hash);
  if (!match) return false;

  const [, memory, passes, parallelism, encodedNonce, encodedTag] = match;
  const expectedTag = Buffer.from(encodedTag!, "base64");
  const actualTag = await derive("argon2id", {
    message: password,
    nonce: Buffer.from(encodedNonce!, "base64"),
    memory: Number(memory),
    passes: Number(passes),
    parallelism: Number(parallelism),
    tagLength: expectedTag.length,
  });

  return timingSafeEqual(actualTag, expectedTag);
}

function encodeBase64(bytes: Buffer): string {
  return bytes.toString("base64").replace(/=+$/, "");
}
