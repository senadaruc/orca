import { describe, expect, it } from 'vitest'
import {
  CLAUDE_HANDOVER_TRANSCRIPT_MAX_LINES,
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

describe('sanitizeClaudeHandoverTranscript set-up', () => {
  it('keeps only the conversation, strips the permission mode and relinks past dropped lines', () => {
    const raw = [
      '{"type":"permission-mode","permissionMode":"bypassPermissions","sessionId":"s"}',
      '{"type":"mode","mode":"auto","sessionId":"s"}',
      '{"type":"bridge-session","ownerAccountUuid":"acc-1","sessionId":"s"}',
      '{"type":"future-line-kind","sessionId":"s"}',
      '{"type":"user","uuid":"u1","parentUuid":null,"permissionMode":"bypassPermissions","permissionDecision":{"decision":"accept","source":"config","reasonType":"mode"},"message":"hi"}',
      '{"type":"attachment","uuid":"a1","parentUuid":"u1","attachment":{"type":"auto_mode","bypass":true}}',
      '{"type":"attachment","uuid":"a2","parentUuid":"a1","attachment":{"type":"command_permissions","allowedTools":["Bash"]}}',
      '{"type":"assistant","uuid":"r1","parentUuid":"a2","message":"hello"}',
      '{"type":"system","uuid":"x1","parentUuid":"r1","subtype":"future_subtype"}',
      '{"type":"system","uuid":"c1","parentUuid":"x1","logicalParentUuid":"x1","subtype":"compact_boundary"}',
      '{"type":"ai-title","aiTitle":"Greeting","sessionId":"s"}'
    ].join('\n')
    expect(sanitizeClaudeHandoverTranscript(raw).text).toBe(
      '{"type":"user","uuid":"u1","parentUuid":null,"message":"hi"}\n' +
        '{"type":"assistant","uuid":"r1","parentUuid":"u1","message":"hello"}\n' +
        '{"type":"system","uuid":"c1","parentUuid":"r1","logicalParentUuid":"r1","subtype":"compact_boundary"}\n' +
        '{"type":"ai-title","aiTitle":"Greeting","sessionId":"s"}\n'
    )
  })
})

const OLD_ID = '11111111-1111-4111-8111-111111111111'
const NEW_ID = '22222222-2222-4222-8222-222222222222'

describe('rewriteClaudeHandoverTranscript', () => {
  it('moves the session id, working folder and memory folder, and drops account lines again', () => {
    const raw = [
      '{"type":"session-owner","accountUuid":"acc-1"}',
      '{"type":"user","sessionId":"11111111-1111-4111-8111-111111111111","cwd":"/Users/ann/orca","message":"see /Users/ann/orca/a.ts, not /Users/ann/orca-old/b.ts or /Users/ann/orcadyne"}',
      '{"type":"cost-state","totalCostUsd":1}',
      '{"type":"permission-mode","permissionMode":"acceptEdits","sessionId":"11111111-1111-4111-8111-111111111111"}',
      '{"type":"last-prompt","lastPrompt":"go","sessionId":"11111111-1111-4111-8111-111111111111"}',
      '{"type":"future-line-kind","sessionId":"11111111-1111-4111-8111-111111111111"}',
      '{"type":"assistant","sessionId":"11111111-1111-4111-8111-111111111111","permissionMode":"bypassPermissions","message":"ok"}',
      '{"type":"attachment","sessionId":"11111111-1111-4111-8111-111111111111","attachment":{"type":"file","path":"/Users/ann/.claude/projects/-Users-ann-orca/memory/MEMORY.md"}}'
    ].join('\n')
    expect(
      rewriteClaudeHandoverTranscript(raw, {
        sourceSessionId: OLD_ID,
        sessionId: NEW_ID,
        sourceCwd: '/Users/ann/orca',
        cwd: '/home/bob/work/orca'
      })
    ).toBe(
      '{"type":"user","sessionId":"22222222-2222-4222-8222-222222222222","cwd":"/home/bob/work/orca","message":"see /home/bob/work/orca/a.ts, not /Users/ann/orca-old/b.ts or /Users/ann/orcadyne"}\n' +
        '{"type":"assistant","sessionId":"22222222-2222-4222-8222-222222222222","message":"ok"}\n' +
        '{"type":"attachment","sessionId":"22222222-2222-4222-8222-222222222222","attachment":{"type":"file","path":"/Users/ann/.claude/projects/-home-bob-work-orca/memory/MEMORY.md"}}\n'
    )
  })

  it('keeps JSON escaping intact for paths with backslashes and quotes', () => {
    const raw =
      '{"type":"user","sessionId":"11111111-1111-4111-8111-111111111111","cwd":"C:\\\\Users\\\\ann\\\\or\\"ca","message":"C:\\\\Users\\\\ann\\\\or\\"ca\\\\src"}'
    const moved = rewriteClaudeHandoverTranscript(raw, {
      sourceSessionId: OLD_ID,
      sessionId: NEW_ID,
      sourceCwd: 'C:\\Users\\ann\\or"ca',
      cwd: 'D:\\work\\$&"x'
    })
    expect(JSON.parse(moved)).toEqual({
      type: 'user',
      sessionId: NEW_ID,
      cwd: 'D:\\work\\$&"x',
      message: 'D:\\work\\$&"x\\src'
    })
  })

  it('refuses a line that is not a JSON object', () => {
    const move = { sourceSessionId: OLD_ID, sessionId: NEW_ID, sourceCwd: '/a/b', cwd: '/c/d' }
    expect(() => rewriteClaudeHandoverTranscript('{"type":"user"}\n[1,2]\n', move)).toThrow(
      ClaudeHandoverTranscriptError
    )
    expect(() => rewriteClaudeHandoverTranscript('{"type":"user"}\nnot json\n', move)).toThrow(
      ClaudeHandoverTranscriptError
    )
  })

  it('rewrites string values only, never keys, and collapses duplicate keys', () => {
    const raw =
      '{"type":"user","11111111-1111-4111-8111-111111111111":"11111111-1111-4111-8111-111111111111","/Users/ann/orca":"/Users/ann/orca","message":"a","message":"b"}\n' +
      '{"type":"user","type":"permission-mode","permissionMode":"bypassPermissions"}\n'
    expect(
      rewriteClaudeHandoverTranscript(raw, {
        sourceSessionId: OLD_ID,
        sessionId: NEW_ID,
        sourceCwd: '/Users/ann/orca',
        cwd: '/home/bob/orca'
      })
    ).toBe(
      '{"type":"user","11111111-1111-4111-8111-111111111111":"22222222-2222-4222-8222-222222222222","/Users/ann/orca":"/home/bob/orca","message":"b"}\n'
    )
  })

  it('links past a long chain of dropped lines', () => {
    const dropped = Array.from(
      { length: 5000 },
      (_, index) =>
        `{"type":"attachment","uuid":"d${index}","parentUuid":"${index === 0 ? 'u1' : `d${index - 1}`}","attachment":{"type":"auto_mode"}}`
    )
    const raw = [
      '{"type":"user","uuid":"u1","parentUuid":null}',
      ...dropped.toReversed(),
      '{"type":"assistant","uuid":"r1","parentUuid":"d4999"}',
      '{"type":"assistant","uuid":"r2","parentUuid":"d2500"}'
    ].join('\n')
    expect(
      rewriteClaudeHandoverTranscript(raw, {
        sourceSessionId: OLD_ID,
        sessionId: NEW_ID,
        sourceCwd: '/a/b',
        cwd: '/c/d'
      })
    ).toBe(
      '{"type":"user","uuid":"u1","parentUuid":null}\n' +
        '{"type":"assistant","uuid":"r1","parentUuid":"u1"}\n' +
        '{"type":"assistant","uuid":"r2","parentUuid":"u1"}\n'
    )
  })

  it.each([
    ['a session id that is not a UUID', { sourceSessionId: 's-old' }],
    ['the filesystem root', { sourceCwd: '/' }],
    ['a bare drive', { sourceCwd: 'C:\\' }],
    ['a folder one deep', { sourceCwd: '/Users' }],
    ['a relative folder', { sourceCwd: 'Users/ann' }],
    ['an unnormalised folder', { sourceCwd: '/Users/ann/../bob' }],
    ['an empty folder', { sourceCwd: '' }]
  ])('refuses %s', (_name, change) => {
    const move = {
      sourceSessionId: OLD_ID,
      sessionId: NEW_ID,
      sourceCwd: '/a/b',
      cwd: '/c/d',
      ...change
    }
    expect(() => rewriteClaudeHandoverTranscript('{"type":"user"}\n', move)).toThrow(
      ClaudeHandoverTranscriptError
    )
  })

  it('refuses a file with more lines than the cap', () => {
    const move = { sourceSessionId: OLD_ID, sessionId: NEW_ID, sourceCwd: '/a/b', cwd: '/c/d' }
    expect(() =>
      rewriteClaudeHandoverTranscript(
        `{"type":"user"}${'\n'.repeat(CLAUDE_HANDOVER_TRANSCRIPT_MAX_LINES)}`,
        move
      )
    ).toThrow(ClaudeHandoverTranscriptError)
  })
})
