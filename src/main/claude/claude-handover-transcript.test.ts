import { describe, expect, it } from 'vitest'
import {
  ClaudeHandoverTranscriptError,
  rewriteClaudeHandoverTranscript,
  sanitizeClaudeHandoverTranscript
} from './claude-handover-transcript'

const SENDER = [
  '{"type":"session-owner","accountUuid":"acc-1","organizationUuid":"org-1"}',
  '{"type":"user","sessionId":"s-old","cwd":"/Users/ann/orca","gitBranch":"main","version":"2.1.332","message":{"content":"edit /Users/ann/orca/src/a.ts"}}',
  '{"type":"cost-state","totalCostUsd":4.2}',
  '{"type":"assistant","sessionId":"s-old","cwd":"/Users/ann/orca","version":"2.1.333","accountUuid":"acc-1"}',
  '{"type":"user","sessionId":"s-old","cwd":"/Users/ann/orca"',
  ''
].join('\n')

describe('sanitizeClaudeHandoverTranscript', () => {
  it('drops account, organisation and spend lines and keeps the rest', () => {
    expect(sanitizeClaudeHandoverTranscript(SENDER)).toEqual({
      text:
        '{"type":"user","sessionId":"s-old","cwd":"/Users/ann/orca","gitBranch":"main","version":"2.1.332","message":{"content":"edit /Users/ann/orca/src/a.ts"}}\n' +
        '{"type":"assistant","sessionId":"s-old","cwd":"/Users/ann/orca","version":"2.1.333"}\n',
      cwd: '/Users/ann/orca',
      version: '2.1.333'
    })
  })
})

describe('rewriteClaudeHandoverTranscript', () => {
  it('moves the session id, working folder and memory folder, and drops account lines again', () => {
    const raw = [
      '{"type":"session-owner","accountUuid":"acc-1"}',
      '{"type":"user","sessionId":"s-old","cwd":"/Users/ann/orca","message":"see /Users/ann/orca/a.ts, not /Users/ann/orca-old/b.ts or /Users/ann/orcadyne"}',
      '{"type":"cost-state","totalCostUsd":1}',
      '{"type":"attachment","sessionId":"s-old","path":"/Users/ann/.claude/projects/-Users-ann-orca/memory/MEMORY.md"}'
    ].join('\n')
    expect(
      rewriteClaudeHandoverTranscript(raw, {
        sourceSessionId: 's-old',
        sessionId: 's-new',
        sourceCwd: '/Users/ann/orca',
        cwd: '/home/bob/work/orca'
      })
    ).toBe(
      '{"type":"user","sessionId":"s-new","cwd":"/home/bob/work/orca","message":"see /home/bob/work/orca/a.ts, not /Users/ann/orca-old/b.ts or /Users/ann/orcadyne"}\n' +
        '{"type":"attachment","sessionId":"s-new","path":"/Users/ann/.claude/projects/-home-bob-work-orca/memory/MEMORY.md"}\n'
    )
  })

  it('keeps JSON escaping intact for paths with backslashes and quotes', () => {
    const raw =
      '{"type":"user","sessionId":"s-old","cwd":"C:\\\\Users\\\\ann\\\\or\\"ca","message":"C:\\\\Users\\\\ann\\\\or\\"ca\\\\src"}'
    const moved = rewriteClaudeHandoverTranscript(raw, {
      sourceSessionId: 's-old',
      sessionId: 's-new',
      sourceCwd: 'C:\\Users\\ann\\or"ca',
      cwd: 'D:\\work\\$&"x'
    })
    expect(JSON.parse(moved)).toEqual({
      type: 'user',
      sessionId: 's-new',
      cwd: 'D:\\work\\$&"x',
      message: 'D:\\work\\$&"x\\src'
    })
  })

  it('refuses a line that is not a JSON object', () => {
    const move = { sourceSessionId: 's-old', sessionId: 's-new', sourceCwd: '/a/b', cwd: '/c/d' }
    expect(() => rewriteClaudeHandoverTranscript('{"type":"user"}\n[1,2]\n', move)).toThrow(
      ClaudeHandoverTranscriptError
    )
    expect(() => rewriteClaudeHandoverTranscript('{"type":"user"}\nnot json\n', move)).toThrow(
      ClaudeHandoverTranscriptError
    )
  })
})
