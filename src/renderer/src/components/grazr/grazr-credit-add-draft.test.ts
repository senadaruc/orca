import { describe, expect, it } from 'vitest'
import { grazrPoolLabelFromAccount } from './grazr-credit-add-draft'

describe('grazrPoolLabelFromAccount', () => {
  it.each([
    ['senad.aruc@icloud.com', 'senad-aruc-icloud-com'],
    ['Studio Max', 'studio-max'],
    ['--Team__Ops!!', 'team__ops'],
    [
      'engineering.platform.team.shared.abcdef@example.com',
      'engineering-platform-team-shared-abcdef'
    ]
  ])('%s becomes %s', (name, label) => {
    expect(grazrPoolLabelFromAccount(name)).toBe(label)
  })
})
