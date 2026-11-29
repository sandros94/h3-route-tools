import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(argon2);

/** OWASP's minimum for Argon2id: 19 MiB of memory, two passes, one lane. */
const PARAMETERS = { memory: 19_456, passes: 2, parallelism: 1, tagLength: 32 };

const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([\w+/]+)\$([\w+/]+)$/;

/**
 * Hashes a password with Argon2id and a random salt, as a PHC string that carries its
 * parameters, such as `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`.
 */
export async function hashPassword(password: string): Promise<string> {
  const { memory, passes, parallelism } = PARAMETERS;
  const nonce = randomBytes(16);
  const tag = await derive("argon2id", { ...PARAMETERS, message: password, nonce });
  const params = `m=${memory},t=${passes},p=${parallelism}`;
  return `$argon2id$v=19$${params}$${encode(nonce)}$${encode(tag)}`;
}

/** Whether a password matches a hash of {@link hashPassword}, compared in constant time. */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const match = PHC.exec(hash);
  if (!match) return false;
  const [, memory, passes, parallelism, nonce, expected] = match;
  const tag = Buffer.from(expected!, "base64");
  const actual = await derive("argon2id", {
    message: password,
    nonce: Buffer.from(nonce!, "base64"),
    memory: Number(memory),
    passes: Number(passes),
    parallelism: Number(parallelism),
    tagLength: tag.length,
  });
  return timingSafeEqual(actual, tag);
}

function encode(bytes: Buffer): string {
  return bytes.toString("base64").replace(/=+$/, "");
}
