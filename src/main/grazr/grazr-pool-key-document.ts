import { inspect } from 'node:util'

const HIDDEN = '[grazr key document]'
const KEY_SHAPE = /sk-ant-[A-Za-z0-9_-]*/g
// A bare kind such as `sk-ant-api` or `sk-ant-api03-` names no key, so a refusal can say which kind it wants.
const KIND_ONLY = /^sk-ant-[a-z]{2,5}(?:\d{2})?-?$/

/** `org export`'s stdout: the organizations with their API keys. It lives in main memory only,
 *  goes from one engine's stdout to another's stdin, and prints as a placeholder everywhere. */
export class GrazrKeyDocument {
  readonly #bytes: Buffer

  constructor(bytes: Buffer) {
    this.#bytes = bytes
  }

  /** The bytes for an engine's stdin, never for a message. */
  bytesForStdin(): Buffer {
    return this.#bytes
  }

  isEmpty(): boolean {
    return this.#bytes.every((byte) => byte === 0x20 || byte === 0x0a || byte === 0x0d)
  }

  zero(): void {
    this.#bytes.fill(0)
  }

  toString(): string {
    return HIDDEN
  }

  toJSON(): string {
    return HIDDEN
  }

  [inspect.custom](): string {
    return HIDDEN
  }
}

/** Anything shaped like an Anthropic key, out of text that may reach a message or a log. */
export function redactGrazrKeys(text: string): string {
  return text.replace(KEY_SHAPE, (found) => (KIND_ONLY.test(found) ? found : '[redacted]'))
}
