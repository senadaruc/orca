export const CLAUDE_RATE_LIMIT_CHOICES = ['stop', 'continue', 'credits'] as const
export type ClaudeRateLimitChoice = (typeof CLAUDE_RATE_LIMIT_CHOICES)[number]

export type ClaudeRateLimitPrompt = {
  title: string
  body: string
  choices: { id: ClaudeRateLimitChoice; label: string }[]
  selected: number
}

const TITLE = 'What do you want to do?'
const FOOTER = 'Enter to confirm \u00b7 Esc to cancel'
const RATE_LIMIT =
  /You've hit your (?:[0-9]+-hour|weekly|daily) limit \u00b7 resets ([A-Za-z0-9:()/. ,+-]{1,64})$/
const CONTINUE =
  /^Wait here, then continue automatically (?:at \d{1,2}(?::\d{2})?(?: ?(?:am|pm|AM|PM))?|shortly|when the limit resets)$/

/** Read the complete live menu immediately below the last horizontal rule. */
export function readClaudeRateLimitPrompt(lines: readonly string[]): ClaudeRateLimitPrompt | null {
  const rows = lines.slice(-16).map((line) => line.replaceAll('\u00a0', ' ').trim())
  const rule = rows.findLastIndex((line) => /^[\u2500\u2501\u2594]{8,}$/.test(line))
  if (rule === -1) {
    return null
  }
  const menu = rows.slice(rule + 1).filter(Boolean)
  if (menu.length !== 5 || menu[0] !== TITLE || menu[4] !== FOOTER) {
    return null
  }
  const body = rows
    .slice(0, rule)
    .toReversed()
    .map((line) => line.match(RATE_LIMIT)?.[0])
    .find(Boolean)
  if (!body) {
    return null
  }
  let selected = -1
  const choices: ClaudeRateLimitPrompt['choices'] = []
  for (const [index, id] of CLAUDE_RATE_LIMIT_CHOICES.entries()) {
    const row = menu[index + 1]?.match(/^(\u276f\s*)?([123])\.\s+(.+)$/)
    if (!row || row[2] !== String(index + 1)) {
      return null
    }
    const label = row[3]!
    if (
      (id === 'stop' && label !== 'Stop and wait for limit to reset') ||
      (id === 'continue' && !CONTINUE.test(label)) ||
      (id === 'credits' && label !== 'Switch to usage credits')
    ) {
      return null
    }
    if (row[1]) {
      if (selected !== -1) {
        return null
      }
      selected = index
    }
    choices.push({ id, label })
  }
  return selected === -1
    ? null
    : { title: TITLE, body: body.replace(' \u00b7 ', ' - '), choices, selected }
}
