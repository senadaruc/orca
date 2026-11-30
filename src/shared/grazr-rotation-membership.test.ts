import { describe, expect, it } from 'vitest'
import { grazrOrderWith, grazrOrderWithout } from './grazr-rotation-membership'

const accounts = ['gmail', 'icloud', 'work'].map((name) => ({ id: name, name }))
const report = (order: string[]) => ({ order, accounts })

describe('grazr rotation membership', () => {
  it('disables from an empty ACCOUNTS by listing the rest, and never writes an empty one', () => {
    expect(grazrOrderWithout(report([]), 'icloud')).toEqual(['gmail', 'work'])
    expect(grazrOrderWithout(report(['work', 'ghost']), 'work')).toBeNull()
  })

  it('enables at the end, dropping names with no record', () => {
    expect(grazrOrderWith(report(['work', 'ghost']), 'gmail')).toEqual(['work', 'gmail'])
  })
})
