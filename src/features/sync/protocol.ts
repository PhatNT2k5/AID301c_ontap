// Shared shape of the sync API. api/sync.ts repeats these on purpose (it must bundle on its own).

export type SyncEntry = { value: unknown; updatedAt: number };
export type SyncEntries = Record<string, SyncEntry>;

/** Learning data that follows the learner across devices. Device preferences (sound, theme, pet) stay local. */
export const SYNCED_KEYS = ["progress-v1", "notebook-v1"] as const;

// 32 symbols without I and O, so a code is easy to read aloud and type on a tablet.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 10;
const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{10}$/;

export const generateCode = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (b) => ALPHABET[b & 31]).join("");
};

/** Accepts what people type: lower case, spaces, dashes. */
export const normalizeCode = (input: string): string => input.toUpperCase().replace(/[^A-Z0-9]/g, "");

export const isValidCode = (code: string): boolean => CODE_PATTERN.test(code);

export const formatCode = (code: string): string => `${code.slice(0, 5)}-${code.slice(5)}`;
