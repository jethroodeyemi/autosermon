/**
 * NVIDIA's pair, without a model: what is installed, what the worker keeps of
 * a sentence read again with context, the order settled sentences reach the
 * transcript in, and when a paragraph ends.
 *
 * Each of these fails quietly in a church. A wrong size in the catalogue
 * leaves an install that loads a truncated model; a settled sentence out of
 * order puts the sermon's words in the wrong order on the operator's screen;
 * a paragraph broken on provisional text writes a sentence down twice.
 */
import os from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { gzipSync } from 'fflate'
import { NEMOTRON_160, NEMOTRON_560, NVIDIA_DEFAULT, NVIDIA_MODELS, NVIDIA_MULTILINGUAL, PARAKEET_V2, PARAKEET_V3, SPEAKER, TAGGER, componentUrl, fitsNvidia, isNvidia, modelBytes, nativeFor, nvidiaModel, untar } from '../../src/main/services/transcription/nvidia/install'
import { MEANING_MODEL } from '../../src/main/services/director/meaning'
import { LOCAL_MODELS, recommendedLocalModel, resolveModelId } from '../../src/main/services/transcription/modes'
import { defaultSettings } from '../../src/shared/defaults'
import { TwoPassLines } from '../../src/main/services/transcription/nvidia/driver'
import { backToPause, inOtherLetters, inOtherWords, phraseEnded, streamed, withoutRepeat, wordsFrom } from '../../src/main/services/transcription/nvidia/worker'
import { wordsToTellBy } from '../../src/shared/words'
import { endsParagraph, type BreakFacts } from '../../src/main/services/transcription/paragraphs'

describe('the NVIDIA catalogue', () => {
  it('pairs a streaming model with the one that settles, and names every file with its size', () => {
    expect(NVIDIA_MODELS.map((m) => m.id)).toEqual(['nvidia-nemotron-parakeet', 'nvidia-nemotron-parakeet-160', NVIDIA_MULTILINGUAL])
    for (const def of NVIDIA_MODELS) {
      expect(def.settle).toBe(def.id === NVIDIA_MULTILINGUAL ? PARAKEET_V3 : PARAKEET_V2)
      // What settles a language is a language the stream hears.
      expect(def.settles.filter((l) => !def.languages.includes(l))).toEqual([])
      for (const c of [def.stream, def.settle]) {
        const names = c.files.map(([name]) => name)
        for (const needed of ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt']) expect(names, `${c.dir}`).toContain(needed)
        for (const [name, size] of c.files) expect(size, `${c.dir} ${name}`).toBeGreaterThan(0)
        expect(c.repo.endsWith(c.dir), c.repo).toBe(true)
      }
      // Two 0.6B models in int8: over a gigabyte between them, and worth knowing before it is offered.
      expect(modelBytes(def)).toBeGreaterThan(1_300_000_000)
    }
  })

  it('is the default, and what the app recommends wherever it fits', () => {
    expect(defaultSettings().transcription.mode).toBe('local')
    expect(defaultSettings().transcription.localModel).toBe(NVIDIA_DEFAULT)
    expect(nvidiaModel(NVIDIA_DEFAULT)?.stream.dir).toContain('560ms')
    if (fitsNvidia()) expect(recommendedLocalModel()).toBe(NVIDIA_DEFAULT)
    else expect(recommendedLocalModel()).toMatch(/^whisper-/)
  })

  it('offers four models, and moves anyone on a model it no longer offers to the nearest one kept', () => {
    expect(LOCAL_MODELS.map((m) => m.id)).toEqual(['whisper-base', 'whisper-small'])
    for (const id of ['nvidia-nemotron-parakeet', 'nvidia-nemotron-parakeet-160', 'whisper-base', 'whisper-small']) expect(resolveModelId(id)).toBe(id)
    expect(resolveModelId('whisper-tiny')).toBe('whisper-base')
    expect(resolveModelId('whisper-tiny.en')).toBe('whisper-base')
    expect(resolveModelId('whisper-large-v3-turbo')).toBe('whisper-small')
    expect(resolveModelId('whisper-medium.en')).toBe('whisper-small')
    for (const id of ['moonshine-tiny', 'moonshine-small', 'moonshine-medium', 'something-else']) {
      expect(resolveModelId(id), id).toBe(NVIDIA_DEFAULT)
    }
  })

  it('knows its own ids apart from the other engines', () => {
    expect(isNvidia('nvidia-nemotron-parakeet')).toBe(true)
    expect(isNvidia('nvidia-nemotron-parakeet-160')).toBe(true)
    expect(isNvidia('moonshine-small')).toBe(false)
    expect(isNvidia('whisper-small')).toBe(false)
    expect(nvidiaModel('nvidia-nemotron-parakeet')?.chunkSeconds).toBe(0.56)
    expect(nvidiaModel('nvidia-nemotron-parakeet-160')?.chunkSeconds).toBe(0.16)
    expect(nvidiaModel('whisper-small')).toBeUndefined()
  })

  it('offers the 160 ms stream for strong computers: the same settling, more threads, and its own encoder', () => {
    const quick = nvidiaModel('nvidia-nemotron-parakeet-160')!
    const usual = nvidiaModel(NVIDIA_DEFAULT)!
    expect(quick.stream).toBe(NEMOTRON_160)
    expect(quick.settle).toBe(usual.settle)
    // On two threads it read at 0.85 of real time on this laptop with the owner's programs open; on four, 0.63.
    expect(quick.threads).toBeGreaterThan(usual.threads)
    expect(quick.minThreads).toBeGreaterThan(usual.minThreads)
    // The decoder, joiner and tokens are the 560 ms export's; only the encoder is another file.
    expect(NEMOTRON_160.files.slice(1)).toEqual(NEMOTRON_560.files.slice(1))
    expect(NEMOTRON_160.dir).toContain('160ms')
    expect(NEMOTRON_160.rev).toBe('237e551abd7a411ef92d3595454d9f6ab5fe7d6c')
    // Beside the default it adds its stream alone, about 660 MB: the settling model is the same one.
    expect(NEMOTRON_160.files.reduce((n, [, size]) => n + size, 0)).toBeGreaterThan(650_000_000)
    expect(modelBytes(quick)).toBe(modelBytes(usual))
  })

  it('fits a computer by its processor threads: the default on four, the 160 ms stream on its own number', () => {
    const quick = nvidiaModel('nvidia-nemotron-parakeet-160')!
    const cpus = vi.spyOn(os, 'cpus')
    const mem = vi.spyOn(os, 'totalmem').mockReturnValue(16 * 1024 ** 3)
    try {
      const threads = (n: number): void => {
        cpus.mockReturnValue(Array.from({ length: n }, () => ({}) as os.CpuInfo))
      }
      if (!nativeFor()) return
      threads(8)
      expect(fitsNvidia()).toBe(true)
      expect(fitsNvidia(quick)).toBe(quick.minThreads <= 8)
      threads(quick.minThreads)
      expect(fitsNvidia(quick)).toBe(true)
      threads(quick.minThreads - 1)
      expect(fitsNvidia(quick)).toBe(false)
      threads(3)
      expect(fitsNvidia()).toBe(false)
    } finally {
      cpus.mockRestore()
      mem.mockRestore()
    }
  })
})

/** A one-file npm tarball: a ustar header, the body padded to 512, two empty blocks. */
const npmTarball = (name: string, body: string): Uint8Array => {
  const header = Buffer.alloc(512)
  header.write(`package/${name}`, 0, 'utf8')
  header.write('0000644\0', 100)
  header.write('0000000\0', 108)
  header.write('0000000\0', 116)
  header.write(`${Buffer.byteLength(body).toString(8).padStart(11, '0')}\0`, 124)
  header.write('00000000000\0', 136)
  header.write('        ', 148)
  header.write('0', 156)
  header.write('ustar\0', 257)
  header.write('00', 263)
  let sum = 0
  for (const byte of header) sum += byte
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
  const padded = Buffer.alloc(Math.ceil(Buffer.byteLength(body) / 512) * 512)
  padded.write(body)
  return gzipSync(new Uint8Array(Buffer.concat([header, padded, Buffer.alloc(1024)])))
}

describe('the engine for each computer', () => {
  it('has the compiled half for Windows, Linux and both kinds of Mac', () => {
    for (const [platform, arch, runtime] of [
      ['win32', 'x64', 'onnxruntime.dll'],
      ['linux', 'x64', 'libonnxruntime.so'],
      ['linux', 'arm64', 'libonnxruntime.so'],
      ['darwin', 'arm64', 'libonnxruntime.dylib'],
      ['darwin', 'x64', 'libonnxruntime.dylib']
    ]) {
      const native = nativeFor(platform, arch)
      // The addon requires ../sherpa-onnx-<platform>-<arch>, with "win" for Windows: any other name and it cannot load.
      expect(native?.package.name, `${platform}-${arch}`).toBe(`sherpa-onnx-${platform === 'win32' ? 'win' : platform}-${arch}`)
      expect(native?.package.url).toBe(`https://registry.npmjs.org/${native?.package.name}/-/${native?.package.name}-1.13.8.tgz`)
      expect(native?.package.integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/)
      expect(native?.runtime).toBe(runtime)
    }
  })

  it('offers nothing where sherpa-onnx publishes nothing', () => {
    expect(nativeFor('win32', 'arm64')).toBeNull()
    expect(nativeFor('win32', 'ia32')).toBeNull()
    expect(nativeFor('freebsd', 'x64')).toBeNull()
  })

  it('offers nothing on a Mac older than the addon was built for', () => {
    // Darwin 22 is macOS 13, 23 is 14, 24 is 15. The addon's Mach-O header asks
    // for 14 on Apple silicon and 15 on Intel.
    expect(nativeFor('darwin', 'arm64', '22.6.0')).toBeNull()
    expect(nativeFor('darwin', 'arm64', '23.0.0')).not.toBeNull()
    expect(nativeFor('darwin', 'x64', '23.6.0')).toBeNull()
    expect(nativeFor('darwin', 'x64', '24.1.0')).not.toBeNull()
    // Windows and Linux carry no such floor.
    expect(nativeFor('win32', 'x64', '10.0.17763')).not.toBeNull()
  })
})

describe('unpacking the engine', () => {
  it('reads an npm tarball and drops the package/ prefix', () => {
    const files = untar(npmTarball('lib/index.js', 'module.exports = 42\n'))
    expect([...files.keys()]).toEqual(['lib/index.js'])
    expect(Buffer.from(files.get('lib/index.js')!).toString('utf8')).toBe('module.exports = 42\n')
  })
})

describe('a sentence read again with the seconds before it', () => {
  it('keeps only the words that start inside the sentence', () => {
    const result = {
      text: 'said in the book of Mark 9:23, if you believe',
      tokens: [' said', ' in', ' the', ' book', ' of', ' M', 'ark', ' 9', ':', '2', '3', ',', ' if', ' you', ' believe'],
      timestamps: [0.2, 0.5, 0.7, 0.9, 1.1, 1.3, 1.3, 4.1, 4.2, 4.3, 4.4, 4.4, 4.6, 4.8, 5.0]
    }
    expect(wordsFrom(result, 4.0)).toBe('9:23, if you believe')
    expect(wordsFrom(result, 0)).toBe('said in the book of Mark 9:23, if you believe')
  })

  it('keeps a word whole when it runs on into the sentence', () => {
    // s16's choir: a held "consuming" began before the pause, and the line opened on "uming fire".
    const result = {
      text: 'you are consuming fire',
      tokens: [' you', ' are', ' cons', 'um', 'ing', ' fire'],
      timestamps: [0.1, 0.4, 0.7, 1.2, 1.5, 1.9]
    }
    expect(wordsFrom(result, 1.3)).toBe('consuming fire')
    expect(wordsFrom(result, 1.6)).toBe('fire')
  })

  it('falls back to the text when there are no timings', () => {
    expect(wordsFrom({ text: ' Amen. ' }, 3)).toBe('Amen.')
  })

  it('drops the last word of the sentence before when it is heard again', () => {
    // Live on s14: "First Kings." then "Kings 8:56 says", which lost 1 Kings 8:56.
    expect(withoutRepeat('church God. First Kings.', 'Kings 8:56 says')).toBe('8:56 says')
    expect(withoutRepeat('he said', 'Holy, holy, holy')).toBe('Holy, holy, holy')
    expect(withoutRepeat('Amen.', 'Amen')).toBe('Amen')
  })
})

describe('what the transcript is told', () => {
  const record = (): { said: Array<[string, boolean, number]>; lines: TwoPassLines } => {
    const said: Array<[string, boolean, number]> = []
    return { said, lines: new TwoPassLines((text, final, from) => said.push([text, final, from])) }
  }

  it('shows a finished sentence until its settled reading replaces it', () => {
    const { said, lines } = record()
    lines.onPartial(0, 'Jesus said in the book of Mark', 10)
    lines.onPartial(0, 'Jesus said in the book of Mark nine twenty three', 10)
    lines.onClosed(0, 'Jesus said in the book of Mark nine twenty three', 10)
    lines.onPartial(1, 'If you believe', 14)
    lines.onSettled(0, 'Jesus said in the book of Mark 9:23.')
    expect(said).toEqual([
      ['Jesus said in the book of Mark', false, 10],
      ['Jesus said in the book of Mark nine twenty three', false, 10],
      ['Jesus said in the book of Mark nine twenty three If you believe', false, 10],
      ['Jesus said in the book of Mark 9:23.', true, 10],
      ['If you believe', false, 14]
    ])
    expect(lines.idle).toBe(true)
  })

  it('passes on the quiet after the newest word only while the text ends on the sentence still being spoken', () => {
    const said: Array<[string, number | undefined]> = []
    const lines = new TwoPassLines((text, _final, _from, quiet) => said.push([text, quiet]))
    lines.onPartial(0, 'Matthew five four', 10, 0.5)
    lines.onClosed(0, 'Matthew five four', 10)
    lines.onPartial(1, 'blessed are', 14, 0.1)
    lines.onSettled(0, 'Matthew 5:4.')
    lines.onClosed(1, 'blessed are they', 14)
    expect(said).toEqual([
      ['Matthew five four', 0.5],
      ['Matthew five four blessed are', 0.1],
      ['Matthew 5:4.', undefined],
      ['blessed are', 0.1],
      ['blessed are they', undefined]
    ])
  })

  it('commits in the order the sentences were said, whichever settles first', () => {
    const { said, lines } = record()
    lines.onClosed(0, 'first sentence', 0)
    lines.onClosed(1, 'second sentence', 3)
    lines.onSettled(1, 'Second sentence.')
    expect(said.filter(([, final]) => final)).toEqual([])
    lines.onSettled(0, 'First sentence.')
    expect(said.filter(([, final]) => final)).toEqual([
      ['First sentence.', true, 0],
      ['Second sentence.', true, 3]
    ])
  })

  it('commits lyrics read out of a stretch the stream heard nothing in, and nothing out of silence', () => {
    const { said, lines } = record()
    lines.onClosed(0, '', 0)
    lines.onClosed(1, '', 2.8)
    lines.onSettled(0, '')
    lines.onSettled(1, 'You do mighty things, you move my way.')
    expect(said).toEqual([['You do mighty things, you move my way.', true, 2.8]])
    expect(lines.idle).toBe(true)
  })

  it('keeps the streamed words when the second reading hears nothing', () => {
    const { said, lines } = record()
    lines.onClosed(0, 'Amen', 0)
    lines.onSettled(0, '   ')
    expect(said[said.length - 1]).toEqual(['Amen', true, 0])
  })
})

describe('when a paragraph ends', () => {
  const facts = (over: Partial<BreakFacts>): BreakFacts => ({
    open: true,
    final: false,
    ahead: false,
    committed: 'earlier words',
    overlong: false,
    gap: 1,
    measured: true,
    ...over
  })

  it('is unchanged for drivers whose provisional text trails their finals', () => {
    expect(endsParagraph(facts({ open: false }))).toBe(true)
    expect(endsParagraph(facts({ gap: 9 }))).toBe(true)
    expect(endsParagraph(facts({ gap: 9, measured: false }))).toBe(false)
    expect(endsParagraph(facts({ overlong: true }))).toBe(true)
    expect(endsParagraph(facts({}))).toBe(false)
  })

  it('never ends on provisional text that runs ahead of its finals', () => {
    expect(endsParagraph(facts({ ahead: true, gap: 30 }))).toBe(false)
    expect(endsParagraph(facts({ ahead: true, overlong: true }))).toBe(false)
  })

  it('ends on a final after a pause, but not before anything was committed', () => {
    expect(endsParagraph(facts({ ahead: true, final: true, gap: 9 }))).toBe(true)
    expect(endsParagraph(facts({ ahead: true, final: true, overlong: true }))).toBe(true)
    expect(endsParagraph(facts({ ahead: true, final: true, gap: 9, committed: '' }))).toBe(false)
    expect(endsParagraph(facts({ ahead: true, final: true, open: false }))).toBe(true)
  })
})

/*
 * On 7 Nov 2026 the Parakeet export was published again, with another
 * encoder, and every new install fetched from `main` stopped at "The download
 * was incomplete". Each file is fetched from the commit it was measured at.
 */
describe('every model downloaded comes from a fixed commit', () => {
  const COMMIT = /^[0-9a-f]{40}$/
  it('the speech models, the speaker model and the tagger', () => {
    const parts = [...NVIDIA_MODELS.flatMap((m) => [m.stream, m.settle]), SPEAKER, TAGGER]
    for (const c of parts) {
      expect(c.rev, c.repo).toMatch(COMMIT)
      for (const [name] of c.files) expect(componentUrl(c, name)).toBe(`https://huggingface.co/${c.repo}/resolve/${c.rev}/${name}`)
    }
    expect(PARAKEET_V2.rev).toBe('1ab9323565ddb038682214b292f588070a538ce2')
  })
  it('the meaning model and the whisper models', () => {
    expect(MEANING_MODEL.rev).toMatch(COMMIT)
    for (const m of LOCAL_MODELS) if ('url' in m && typeof m.url === 'string' && m.url.includes('huggingface.co')) expect(m.url).toMatch(/\/resolve\/[0-9a-f]{40}\//)
  })
})

describe('where the multilingual stream is cut', () => {
  const RATE = 16_000
  /** Seconds of sound, loud or quiet, end to end. */
  const sound = (...parts: Array<[seconds: number, level: number]>): Float32Array =>
    Float32Array.from(parts.flatMap(([seconds, level]) => Array.from({ length: seconds * RATE }, (_, i) => level * Math.sin(i / 5))))

  it('goes back to the pause when the reader is already into the next sentence', () => {
    const back = backToPause(sound([3, 0.3], [0.5, 0.001], [0.7, 0.3]))
    expect(back).toBeGreaterThan(0.7)
    expect(back).toBeLessThan(1.2)
  })

  it('stays where it is in silence, and in a clip too short to hold a pause', () => {
    expect(backToPause(sound([3, 0.3], [1, 0.001]))).toBe(0)
    expect(backToPause(sound([0.1, 0.3]))).toBe(0)
  })

  it('knows a phrase and its pause from talking on, from a word too short, and from an empty room', () => {
    expect(phraseEnded(sound([1.2, 0.3], [0.35, 0.001]))).toBe(true)
    expect(phraseEnded(sound([1.6, 0.3]))).toBe(false)
    expect(phraseEnded(sound([0.3, 0.3], [0.35, 0.001]))).toBe(false)
    expect(phraseEnded(sound([2, 0.001]))).toBe(false)
  })

  it('leaves out letters of alphabets nobody is speaking', () => {
    expect(streamed({ text: '当那些日子凯萨อออ有旨意下来' })).toBe('当那些日子凯萨有旨意下来')
    expect(streamed({ text: '다음절', tokens: [' 다음', ' 절'] })).toBe('다음 절')
  })

  it('knows a line the settling model took for another language by its letters', () => {
    expect(inOtherLetters('Исюся распунс', 'ro')).toBe(true)
    expect(inOtherLetters('Isus i-a răspuns', 'ro')).toBe(false)
    expect(inOtherLetters('І Ісус отвічав', 'ru')).toBe(true)
    expect(inOtherLetters('Amen', 'ru')).toBe(true)
    // A name or a number in it is no other language.
    expect(inOtherLetters('Иисус отвечал на YouTube', 'ru')).toBe(false)
    expect(inOtherLetters('3:16', 'ru')).toBe(false)
    for (const said of ['Señor, ¿adónde irás?', 'où étiez-vous', 'Größe', 'żółć', 'è così']) expect(inOtherLetters(said, 'es'), said).toBe(false)
  })

  describe('a line the settling model put into another language', () => {
    const settles = nvidiaModel(NVIDIA_MULTILINGUAL)!.settles
    const tell = (language: string) => wordsToTellBy(language, settles)
    /** The same verse, as the stream hears it in each language the pair settles. */
    const SAID: Record<string, string> = {
      es: 'porque de tal manera amó Dios al mundo que ha dado a su Hijo unigénito para que todo aquel que en él cree no se pierda',
      pt: 'porque Deus amou o mundo de tal maneira que deu o seu Filho unigênito para que todo aquele que nele crê não pereça',
      fr: 'car Dieu a tant aimé le monde qu’il a donné son Fils unique afin que quiconque croit en lui ne périsse point',
      de: 'denn so hat Gott die Welt geliebt dass er seinen eingeborenen Sohn gab damit alle die an ihn glauben nicht verloren werden',
      it: 'poiché Iddio ha tanto amato il mondo che ha dato il suo unigenito Figliuolo affinché chiunque crede in lui non perisca',
      nl: 'want zo lief heeft God de wereld gehad dat Hij zijn eniggeboren Zoon gegeven heeft opdat een ieder die in Hem gelooft niet verderve',
      pl: 'tak bowiem Bóg umiłował świat że dał swego jednorodzonego Syna aby każdy kto w niego wierzy nie zginął ale miał życie wieczne',
      ro: 'fiindcă atât de mult a iubit Dumnezeu lumea că a dat pe singurul Lui Fiu pentru ca oricine crede în El să nu piară',
      ru: 'ибо так возлюбил Бог мир что отдал Сына Своего Единородного дабы всякий верующий в Него не погиб но имел жизнь вечную'
    }
    const ENGLISH = 'For God so loved the world that he gave his only begotten Son, that whosoever believeth in him should not perish.'

    it.each(Object.keys(SAID).map((l) => [l]))('%s: English over it is let go, and its own words are kept', (language) => {
      const heard = SAID[language]!
      expect(inOtherWords(ENGLISH, heard, tell(language))).toBe(true)
      expect(inOtherWords(`${heard[0]!.toUpperCase()}${heard.slice(1)}.`, heard, tell(language))).toBe(false)
      // Read whole where the stream lost most of it.
      expect(inOtherWords(heard, heard.split(' ').slice(0, 5).join(' '), tell(language))).toBe(false)
      expect(inOtherWords(heard, '', tell(language))).toBe(false)
    })

    it('knows one that is half and half', () => {
      const fr = tell('fr')
      expect(inOtherWords('We have ce trésor in the vases de terre.', 'nous avons ce trésor dans des vases de terre', fr)).toBe(true)
      expect(inOtherWords('Il parle at Jérusalem of leur conversion.', 'il parle à Jérusalem de leur conversion', fr)).toBe(true)
      expect(inOtherWords('And ik lees verder.', 'en ik lees verder', tell('nl'))).toBe(false)
      // A word the two share, a name, or an English word the stream heard as well.
      expect(inOtherWords('Il est important, a dit Pierre, on le sait.', 'il est important a dit pierre on le sait', fr)).toBe(false)
      expect(inOtherWords('Le groupe s’appelle The Way of Life.', 'le groupe s’appelle the way of life', fr)).toBe(false)
    })

    it('keeps what a guest or an interpreter says in the other language', () => {
      expect(inOtherWords('It is so good to be with you all this morning.', 'iris so gut tubi wizyu ol dis mornin', tell('es'))).toBe(false)
      expect(inOtherWords('Turn with me to the book of Romans.', 'turn with me to the book of Romans', tell('es'))).toBe(false)
    })

    it('lets go of a stray word where the stream heard nothing, and not of a chapter', () => {
      expect(inOtherWords('And', '', tell('nl'))).toBe(true)
      expect(inOtherWords('So is', '', tell('ru'))).toBe(true)
      expect(inOtherWords('Capítulo seis.', '', tell('es'))).toBe(false)
      expect(inOtherWords('Chapter six.', '', tell('fr'))).toBe(false)
      expect(inOtherWords('Can you please put that on the screen?', '', tell('ro'))).toBe(false)
    })
  })
})
