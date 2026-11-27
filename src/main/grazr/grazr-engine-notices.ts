import { z } from 'zod'
import type { GrazrNotice } from '../../shared/grazr-api-types'

// The engine writes ts as float epoch seconds; GrazrNotice.ts is an ISO string.
const NoticeSchema = z.object({
  ts: z.union([
    z.string(),
    z
      .number()
      .finite()
      .transform((seconds) => new Date(seconds * 1000).toISOString())
  ]),
  title: z.string(),
  body: z.string()
})

// Each line is one JSON notice; a line that is not one is skipped.
export function parseGrazrNotices(stdout: string): GrazrNotice[] {
  return stdout.split('\n').flatMap((line) => {
    try {
      const parsed = NoticeSchema.safeParse(JSON.parse(line))
      return parsed.success ? [parsed.data] : []
    } catch {
      return []
    }
  })
}
