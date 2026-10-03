/**
 * A version the preacher names becomes the one in use, when it is installed.
 *
 * What it must hear: "in the New Living Translation", "the NIV says", "the
 * Amplified puts it". What it must not: the sermon's own "message", "the good
 * news", "on the web", Webster's dictionary, or the King James inside "the New
 * King James".
 */
import { describe, expect, it, vi } from 'vitest'
import { createVersionFollower, namedVersion, plain } from '../../src/main/services/transcription/version-named'
import type { ServiceContext } from '../../src/main/context'
import type { Settings } from '../../src/shared/types'
import { defaultSettings } from '../../src/shared/defaults'

const V = (id: string, name: string): { id: string; name: string } => ({ id, name })

const ALL = [
  V('KJV', 'King James Version'),
  V('NKJV', 'New King James Version'),
  V('NLT', 'New Living Translation'),
  V('NIV', 'New International Version'),
  V('AMP', 'Amplified Bible'),
  V('AMPC', 'Amplified Bible, Classic Edition'),
  V('MSG', 'The Message'),
  V('WEB', 'World English Bible'),
  V('Webster', "Webster's Bible"),
  V('BBE', 'Bible in Basic English')
]

const named = (text: string, installed = ALL): string | null => namedVersion(text, 0, installed)?.id ?? null

describe('namedVersion', () => {
  it.each([
    ['Turn with me to John 3:16 in the New Living Translation.', 'NLT'],
    ['The NIV says it this way', 'NIV'],
    ['and the Amplified puts it like this', 'AMP'],
    ["I'm reading from the Amplified Classic this morning", 'AMPC'],
    ['in the N.L.T.', 'NLT'],
    ["Let's read it from the New King James", 'NKJV'],
    ['The New King James Version says', 'NKJV'],
    ['In the Message Bible it says', 'MSG'],
    ['according to the NIV, faith comes by hearing', 'NIV'],
    ['in the World English Bible', 'WEB'],
    ['the King James says charity, but the NIV says love', 'NIV']
  ])('hears %j as %s', (text, id) => {
    expect(named(text)).toBe(id)
  })

  it.each([
    'the message this morning is about faith',
    'the good news is that he is risen',
    'you can find it on the web',
    'Webster defines faith as',
    'let me put it in basic English',
    'I love the NIV',
    'King James commissioned the translators',
    'the sound was amplified in the room',
    'we are living translations of his word'
  ])('does not switch on %j', (text) => {
    expect(named(text)).toBeNull()
  })

  it('does not hear the King James inside "the New King James", with only the KJV installed', () => {
    const kjvOnly = [V('KJV', 'King James Version'), V('NLT', 'New Living Translation')]
    expect(named('the New King James says', kjvOnly)).toBeNull()
    expect(named('in the King James it says', kjvOnly)).toBe('KJV')
  })

  it('only hears versions that are installed', () => {
    expect(named('in the New Living Translation', [V('KJV', 'King James Version')])).toBeNull()
  })

  it('only hears a name among the words that just arrived', () => {
    const text = 'in the NIV it says, and then he went on'
    expect(namedVersion(text, 0, ALL)?.id).toBe('NIV')
    expect(namedVersion(text, plain(text).indexOf('and then'), ALL)).toBeNull()
  })
})

describe('createVersionFollower', () => {
  const harness = (
    over: Partial<Settings['bible']['general']> = {},
    active = 'KJV',
    installed = ALL
  ): { ctx: ServiceContext; patch: ReturnType<typeof vi.fn>; emit: ReturnType<typeof vi.fn>; toast: ReturnType<typeof vi.fn> } => {
    const settings = defaultSettings()
    settings.bible.defaultTranslation = active
    settings.bible.general = { ...settings.bible.general, ...over }
    const patch = vi.fn(async () => settings)
    const emit = vi.fn()
    const toast = vi.fn()
    const ctx = {
      settings: () => settings,
      patchSettings: patch,
      emit,
      toast,
      services: { bible: { installed: () => installed } }
    } as unknown as ServiceContext
    return { ctx, patch, emit, toast }
  }

  it('makes the named version the one in use, and says so', () => {
    const { ctx, patch, emit, toast } = harness()
    const follower = createVersionFollower(ctx)
    const paragraph = 'Turn with me to John 3:16 in the New Living Translation'
    expect(follower.observe(paragraph, 'in the New Living Translation')?.id).toBe('NLT')
    expect(patch).toHaveBeenCalledWith({ bible: { defaultTranslation: 'NLT' } })
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'transcription:version', id: 'NLT' }))
    expect(toast).toHaveBeenCalledWith('info', 'Switched to NLT.')
  })

  it('reads a name whose first words arrived earlier', () => {
    const { ctx, patch } = harness()
    createVersionFollower(ctx).observe('and in the New International Version', 'International Version')
    expect(patch).toHaveBeenCalledWith({ bible: { defaultTranslation: 'NIV' } })
  })

  it('does nothing when the version is already in use, the setting is off, or only one is installed', () => {
    for (const h of [
      harness({}, 'NLT'),
      harness({ followNamedVersion: false }),
      harness({}, 'KJV', [V('KJV', 'King James Version')])
    ]) {
      expect(createVersionFollower(h.ctx).observe('in the New Living Translation', 'in the New Living Translation')).toBeNull()
      expect(h.patch).not.toHaveBeenCalled()
    }
  })
})
