import { describe, expect, it } from 'vitest'
import { extractTerminalForgeReferences } from './terminal-forge-reference-extraction'

const referencesIn = (line: string): string[] =>
  extractTerminalForgeReferences(line).map((reference) =>
    line.slice(reference.startIndex, reference.endIndex)
  )

describe('extractTerminalForgeReferences', () => {
  it('finds merge requests and issues in agent prose', () => {
    const line =
      'Nothing else has changed: !2935 (the fix for main) is on the train, !2939 closes #41.'
    expect(extractTerminalForgeReferences(line)).toEqual([
      { sigil: '!', number: 2935, startIndex: 26, endIndex: 31 },
      { sigil: '!', number: 2939, startIndex: 68, endIndex: 73 },
      { sigil: '#', number: 41, startIndex: 81, endIndex: 84 }
    ])
  })

  it('finds references inside box-drawn and ASCII table cells', () => {
    expect(referencesIn('│ !2935 │ Fix for main │')).toEqual(['!2935'])
    expect(referencesIn('┃!12┃#7┃')).toEqual(['!12', '#7'])
    expect(referencesIn('| #88 | done |')).toEqual(['#88'])
  })

  it('accepts the documented leading and trailing separators', () => {
    expect(referencesIn('(!1) [#2] {!3} a,#4; b:!5')).toEqual(['!1', '#2', '!3', '#4', '!5'])
    expect(referencesIn('#6, #7. #8; #9: #10! #11? #12')).toEqual([
      '#6',
      '#7',
      '#8',
      '#9',
      '#10',
      '#11',
      '#12'
    ])
  })

  it('matches at the start and end of a line', () => {
    expect(referencesIn('!123')).toEqual(['!123'])
    expect(referencesIn('#1234567')).toEqual(['#1234567'])
  })

  it('rejects references glued to words, symbols or other text', () => {
    expect(referencesIn('foo!123 a#1 x=!2 $!3 /#4 _#5')).toEqual([])
    expect(referencesIn('#123abc !12x #12_')).toEqual([])
    expect(referencesIn('if (a != b) $! !=')).toEqual([])
  })

  it('rejects hex colours, long numbers, zero-led numbers and headings', () => {
    expect(referencesIn('color: #123456ff')).toEqual([])
    expect(referencesIn('#12345678 !12345678')).toEqual([])
    expect(referencesIn('#0 !0123')).toEqual([])
    expect(referencesIn('# 123')).toEqual([])
  })

  it('leaves fragments and queries of http links to the URL link', () => {
    expect(referencesIn('see https://host/page#123 and https://host/a?x=1,#45')).toEqual([])
    expect(referencesIn('https://host/page then #9')).toEqual(['#9'])
  })
})
