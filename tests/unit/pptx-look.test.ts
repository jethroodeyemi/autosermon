/**
 * How a PowerPoint slide looks, and what each way of importing one makes.
 *
 * Little of a slide's look is in the slide: the size and colour of a title are
 * the master's, a box's outline the theme's, a photo's frame the layout's.
 * What is read here is checked against slides PowerPoint drew; these tests
 * hold the rules those pictures showed.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { readPptx, type PptxShape, type PptxSlide } from '../../src/main/services/docs/pptx'
import type { Layer, ShapeLayer, Slide, TextLayer } from '../../src/shared/types'

const office = vi.hoisted(() => ({ render: vi.fn(), save: vi.fn(), read: vi.fn() }))
const filed = vi.hoisted(() => [] as Array<{ name: string; internal: boolean; text: string }>)
vi.mock('../../src/main/services/docs/pptx-office', () => ({ renderWithPowerPoint: office.render, saveAsPptx: office.save }))
vi.mock('../../src/main/services/docs/ocr', () => ({ readPictures: office.read }))
vi.mock('../../src/main/services/media', () => ({
  mediaStore: () => ({
    importBuffer: async (name: string, bytes: Uint8Array, _mime?: string, how?: { internal?: boolean }) => {
      filed.push({ name, internal: how?.internal === true, text: name.endsWith('.svg') ? new TextDecoder().decode(bytes) : '' })
      return { id: name, name, kind: 'image', width: 800, height: 600 }
    }
  })
}))

const { importPresentation } = await import('../../src/main/services/docs/pptx-import')

/* ------------------------------------------------------------ a deck of one's own */

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
  'xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

type Rel = [id: string, type: string, target: string]
const rels = (list: Rel[]): string =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`)
    .join('')}</Relationships>`

interface Made {
  /** What is on each slide; `attrs` and `bg` are for all of them. */
  slides: string[]
  attrs?: string
  hidden?: number[]
  bg?: string
  rels?: Rel[]
  layout?: string
  layoutRels?: Rel[]
  notes?: string
  more?: Record<string, string>
  /** The deck's size, in the pixels xfrm takes; 1920 × 1080 when it does not say. */
  size?: [number, number]
}

const THEME = `<a:theme ${NS}><a:themeElements>
  <a:clrScheme name="Church"><a:dk1><a:srgbClr val="111827"/></a:dk1><a:lt1><a:srgbClr val="FFFAF0"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2>
    <a:lt2><a:srgbClr val="E5E7EB"/></a:lt2><a:accent1><a:srgbClr val="C0392B"/></a:accent1><a:accent2><a:srgbClr val="2563EB"/></a:accent2>
    <a:hlink><a:srgbClr val="0563C1"/></a:hlink></a:clrScheme>
  <a:fontScheme name="Church"><a:majorFont><a:latin typeface="Georgia"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/></a:minorFont></a:fontScheme>
  <a:fmtScheme name="Church">
    <a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:lumMod val="50000"/></a:schemeClr></a:solidFill></a:fillStyleLst>
    <a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
    <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
    <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
      <a:gradFill><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"/></a:gs><a:gs pos="100000"><a:srgbClr val="D1D5DB"/></a:gs></a:gsLst><a:lin ang="5400000"/></a:gradFill></a:bgFillStyleLst>
  </a:fmtScheme></a:themeElements></a:theme>`

const deckOf = ({ slides, attrs = '', hidden = [], bg = '', rels: own = [], layout = '', layoutRels = [], notes, more = {}, size = [1920, 1080] }: Made): Uint8Array => {
  const files: Record<string, string> = {
    'ppt/presentation.xml': `<p:presentation ${NS}><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst>
      <p:sldSz cx="${size[0] * 6350}" cy="${size[1] * 6350}"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels(slides.map((_, i): Rel => [`rId${i + 1}`, 'slide', `slides/slide${i + 1}.xml`])),
    'ppt/slideLayouts/slideLayout1.xml': `<p:sldLayout ${NS}><p:cSld><p:spTree>${layout}</p:spTree></p:cSld></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml'], ...layoutRels]),
    'ppt/slideMasters/slideMaster1.xml': `<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></p:bgPr></p:bg><p:spTree/></p:cSld>
      <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" hlink="hlink"/>
      <p:txStyles>
        <p:titleStyle><a:lvl1pPr algn="l"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:defRPr sz="4400" b="1" cap="all" spc="300">
          <a:solidFill><a:schemeClr val="tx2"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle>
        <p:bodyStyle><a:lvl1pPr marL="228600" indent="-228600"><a:buChar char="•"/><a:defRPr sz="2800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:bodyStyle>
      </p:txStyles></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['rId1', 'theme', '../theme/theme1.xml']]),
    'ppt/theme/theme1.xml': THEME,
    ...(notes
      ? {
          'ppt/notesSlides/notesSlide1.xml': `<p:notes ${NS}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>
            <p:txBody><a:bodyPr/>${para(notes)}</p:txBody></p:sp></p:spTree></p:cSld></p:notes>`
        }
      : {}),
    ...more
  }
  slides.forEach((shapes, i) => {
    files[`ppt/slides/slide${i + 1}.xml`] = `<p:sld ${NS} ${attrs} ${hidden.includes(i) ? 'show="0"' : ''}><p:cSld>${bg}<p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`
    files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = rels([
      ['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      ...(notes && i === 0 ? [['rId90', 'notesSlide', '../notesSlides/notesSlide1.xml'] as Rel] : []),
      ...own
    ])
  })
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])))
}

const run = (text: string, rPr = '<a:rPr/>'): string => `<a:r>${rPr}<a:t>${text}</a:t></a:r>`
const para = (text: string, rPr?: string, pPr = ''): string => `<a:p>${pPr}${run(text, rPr)}</a:p>`
/** Pixels here, on the 1920 × 1080 slide the import makes; 6,350 of PowerPoint's units each. */
const xfrm = (x: number, y: number, w: number, h: number, attrs = ''): string =>
  `<a:xfrm ${attrs}><a:off x="${x * 6350}" y="${y * 6350}"/><a:ext cx="${w * 6350}" cy="${h * 6350}"/></a:xfrm>`
const color = (hex: string, more = ''): string => `<a:solidFill><a:srgbClr val="${hex}">${more}</a:srgbClr></a:solidFill>`
const NO_ROOM = 'lIns="0" tIns="0" rIns="0" bIns="0"'

const shape = (spPr: string, words = '', { ph = '', style = '', body = '<a:bodyPr/>', name = 'Shape 1' } = {}): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="${name}"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${spPr}</p:spPr>${style}${
    words ? `<p:txBody>${body}<a:lstStyle/>${words}</p:txBody>` : ''
  }</p:sp>`
const picture = (spPr: string, blip: string, nvPr = '', name = 'Picture 1'): string =>
  `<p:pic><p:nvPicPr><p:cNvPr id="7" name="${name}"/><p:cNvPicPr/><p:nvPr>${nvPr}</p:nvPr></p:nvPicPr><p:blipFill>${blip}</p:blipFill><p:spPr>${spPr}</p:spPr></p:pic>`
const TITLE = '<p:ph type="title"/>'

const first = (made: Made): PptxSlide => readPptx(deckOf(made)).slides[0]!
type Kind<K extends PptxShape['kind']> = Extract<PptxShape, { kind: K }>
const only = <K extends PptxShape['kind']>(slide: PptxSlide, kind: K): Kind<K> => slide.shapes.find((s): s is Kind<K> => s.kind === kind)!

/* ------------------------------------------------------------ what is read */

describe('the look words are read with', () => {
  it('takes what a run leaves out from its box, the layout, the master and the theme', () => {
    const slide = first({
      layout: `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr>${TITLE}</p:nvPr></p:nvSpPr><p:spPr>${xfrm(100, 100, 1000, 200)}</p:spPr>
        <p:txBody><a:bodyPr anchor="b" lIns="12700"/><a:lstStyle><a:lvl1pPr algn="ctr"><a:defRPr i="1"/></a:lvl1pPr></a:lstStyle>${para('Click to edit')}</p:txBody></p:sp>`,
      slides: [shape('', `<a:p>${run('Grace ')}${run('and truth', `<a:rPr sz="2000" b="0">${color('00FF00')}<a:latin typeface="Lato"/></a:rPr>`)}</a:p>`, { ph: TITLE })]
    })
    const box = only(slide, 'text')
    expect(box.box).toEqual({ x: 635000, y: 635000, w: 6350000, h: 1270000 })
    expect(box.anchor).toBe('bottom')
    expect(box.insets).toMatchObject({ l: 12700, r: 91440 })
    expect(box.paragraphs[0]).toMatchObject({ align: 'center', lineSpacing: 0.9, bullet: false })
    expect(box.paragraphs[0]!.runs[0]).toMatchObject({ size: 44, bold: true, italic: true, caps: true, spacing: 3, color: '#1f2937', font: 'Georgia' })
    // What a run says itself goes first.
    expect(box.paragraphs[0]!.runs[1]).toMatchObject({ size: 20, italic: true, color: '#00ff00', font: 'Lato' })
    expect(box.paragraphs[0]!.runs[1]!.bold).toBeUndefined()
  })

  it('takes a paragraph’s own default look before its box’s', () => {
    const slide = first({ slides: [shape(xfrm(0, 0, 900, 200), para('Selah', '<a:rPr/>', '<a:pPr><a:defRPr sz="3200" b="1"/></a:pPr>'))] })
    expect(only(slide, 'text').paragraphs[0]!.runs[0]).toMatchObject({ size: 32, bold: true })
  })

  it('shrinks words by what the box was shrunk by, and raised ones to two thirds', () => {
    const slide = first({
      slides: [
        shape('', para('A long title') + para('1', '<a:rPr baseline="30000"/>'), {
          ph: TITLE,
          body: '<a:bodyPr><a:normAutofit fontScale="50000" lnSpcReduction="20000"/></a:bodyPr>'
        })
      ]
    })
    const [long, raised] = only(slide, 'text').paragraphs
    expect(long!.runs[0]!.size).toBe(22)
    expect(long!.lineSpacing).toBeCloseTo(0.7)
    expect(raised!.runs[0]!.size).toBeCloseTo(14.67)
  })

  it('writes numbers the way the deck does, on past deeper points', () => {
    const point = (text: string, how: string, level = 0): string => para(text, '<a:rPr/>', `<a:pPr lvl="${level}"><a:buFont typeface="+mj-lt"/><a:buAutoNum type="${how}"/></a:pPr>`)
    const slide = first({
      slides: [shape(xfrm(0, 0, 900, 700), point('One', 'arabicPeriod') + point('under it', 'alphaLcParenR', 1) + point('Two', 'arabicPeriod') + point('Four', 'romanUcPeriod', 1))]
    })
    expect(only(slide, 'text').paragraphs.map((p) => p.mark)).toEqual(['1.', 'a)', '2.', 'I.'])
  })
})

describe('the look shapes are read with', () => {
  const style = `<p:style><a:lnRef idx="2"><a:schemeClr val="accent2"/></a:lnRef><a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef>
    <a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style>`
  const rect = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'

  it('fills, outlines and colours a box by its style in the theme', () => {
    const box = only(first({ slides: [shape(xfrm(0, 0, 400, 200) + rect, para('Give'), { style })] }), 'text')
    expect(box.figure.fill).toEqual({ kind: 'color', color: '#c0392b' })
    expect(box.figure.line).toMatchObject({ width: 25400, color: '#2563eb' })
    expect(box.paragraphs[0]!.runs[0]!.color).toBe('#fffaf0')
  })

  it('lets a box go without, or have its own', () => {
    const bare = only(first({ slides: [shape(`${xfrm(0, 0, 400, 200)}${rect}<a:noFill/><a:ln><a:noFill/></a:ln>`, para('Give'), { style })] }), 'text')
    expect([bare.figure.fill, bare.figure.line]).toEqual([null, null])
    const own = only(first({ slides: [shape(`${xfrm(0, 0, 400, 200)}${rect}${color('000000', '<a:alpha val="50000"/>')}`, para('Give'), { style })] }), 'text')
    expect(own.figure.fill).toEqual({ kind: 'color', color: 'rgba(0,0,0,0.5)' })
  })

  it('turns what is in a turned group with it', () => {
    const slide = first({
      slides: [
        `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="3" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
          <p:grpSpPr><a:xfrm rot="5400000"><a:off x="0" y="0"/><a:ext cx="6350000" cy="6350000"/><a:chOff x="0" y="0"/><a:chExt cx="6350000" cy="6350000"/></a:xfrm></p:grpSpPr>
          ${shape(`${xfrm(0, 450, 200, 100)}${rect}${color('FF0000')}`)}</p:grpSp>`
      ]
    })
    const box = only(slide, 'figure')
    expect(box.rotation).toBe(90)
    // From the middle of the left side to the middle of the top.
    expect({ x: box.box!.x / 6350, y: box.box!.y / 6350 }).toEqual({ x: 400, y: 50 })
  })

  it('finds a placeholder’s picture where the layout keeps it', () => {
    const slide = first({
      layout: `<p:sp><p:nvSpPr><p:cNvPr id="4" name="Frame"/><p:cNvSpPr/><p:nvPr><p:ph type="pic" idx="13"/></p:nvPr></p:nvSpPr>
        <p:spPr>${xfrm(0, 0, 800, 600)}<a:blipFill><a:blip r:embed="rId5"/><a:stretch><a:fillRect/></a:stretch></a:blipFill></p:spPr></p:sp>`,
      layoutRels: [['rId5', 'image', '../media/photo.jpg']],
      rels: [['rId5', 'image', '../media/other.png'], ['rId6', 'image', '../media/logo.png']],
      slides: [picture('', '<a:blip r:embed="rId6"/>', '<p:ph type="pic" idx="13"/>')]
    })
    const shown = only(slide, 'picture')
    expect(shown.media).toBe('ppt/media/logo.png')
    expect(shown.figure.fill).toMatchObject({ kind: 'picture', media: 'ppt/media/photo.jpg' })
  })

  it('puts the layout’s own pictures behind, but not its placeholders, and none when the slide hides them', () => {
    const made: Made = {
      layout: picture(xfrm(1700, 40, 160, 90), '<a:blip r:embed="rId5"/>', '', 'Logo') + shape(xfrm(0, 0, 400, 100), para('Click to edit'), { ph: TITLE }),
      layoutRels: [['rId5', 'image', '../media/logo.png']],
      slides: [shape(xfrm(0, 0, 400, 100), para('Hope'))]
    }
    expect(first(made).behind.map((s) => s.name)).toEqual(['Logo'])
    expect(first({ ...made, attrs: 'showMasterSp="0"' }).behind).toEqual([])
    // It is no part of what the slide says.
    expect(first(made).text).toBe('Hope')
  })
})

describe('the background a slide is read with', () => {
  const bg = (inside: string): string => `<p:bg>${inside}</p:bg>`

  it('is the theme’s when the slide names one of its styles', () => {
    const slide = first({ slides: [''], bg: bg('<p:bgRef idx="1002"><a:schemeClr val="bg2"/></p:bgRef>') })
    expect(slide.background?.gradient).toEqual({ stops: [{ at: 0, color: '#e5e7eb' }, { at: 100, color: '#d1d5db' }], angle: 180 })
  })

  it('is on a white page when it can be seen through, as in a Google Slides deck', () => {
    const slide = first({ slides: [''], bg: bg(`<p:bgPr>${color('9FE4D4', '<a:alpha val="24050"/>')}</p:bgPr>`) })
    expect(slide.background).toEqual({ color: '#e8f8f5' })
    expect(first({ slides: [''], bg: bg('<p:bgPr><a:noFill/></p:bgPr>') }).background).toEqual({ color: '#ffffff' })
  })

  it('is the master’s when neither the slide nor the layout has one', () => {
    expect(first({ slides: [''] }).background).toEqual({ color: '#fffaf0' })
  })
})

describe('tables, diagrams and charts', () => {
  const frame = (inside: string): string =>
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Frame 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
      <p:xfrm><a:off x="0" y="0"/><a:ext cx="6350000" cy="1905000"/></p:xfrm><a:graphic>${inside}</a:graphic></p:graphicFrame>`
  const line = (hex: string, w = 12700): string => `<a:ln w="${w}">${color(hex)}</a:ln>`
  const STYLE = `<a:tblStyleLst ${NS}><a:tblStyle styleId="{1}" styleName="Church">
    <a:wholeTbl><a:tcTxStyle><a:schemeClr val="tx1"/></a:tcTxStyle><a:tcStyle><a:tcBdr><a:insideH><a:ln><a:noFill/></a:ln></a:insideH></a:tcBdr></a:tcStyle></a:wholeTbl>
    <a:band1H><a:tcStyle><a:tcBdr><a:top>${line('888888')}</a:top><a:bottom>${line('888888')}</a:bottom></a:tcBdr><a:fill>${color('EEEEEE')}</a:fill></a:tcStyle></a:band1H>
    <a:firstRow><a:tcTxStyle b="on"><a:schemeClr val="bg1"/></a:tcTxStyle><a:tcStyle><a:tcBdr><a:bottom>${line('FFFFFF', 38100)}</a:bottom></a:tcBdr><a:fill>${color('004080')}</a:fill></a:tcStyle></a:firstRow>
    </a:tblStyle></a:tblStyleLst>`
  const cell = (text: string, tcPr = '<a:tcPr/>'): string => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para(text)}</a:txBody>${tcPr}</a:tc>`
  const row = (...cells: string[]): string => `<a:tr h="476250">${cells.join('')}</a:tr>`
  const table = (...rows: string[]): string =>
    frame(`<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{1}</a:tableStyleId></a:tblPr>
      <a:tblGrid><a:gridCol w="3175000"/><a:gridCol w="3175000"/></a:tblGrid>${rows.join('')}</a:tbl></a:graphicData>`)

  it('gives a table’s cells the look of the part of its style they are in', () => {
    const slide = first({
      more: { 'ppt/tableStyles.xml': STYLE },
      slides: [table(row(cell('Day'), cell('Time')), row(cell('Sunday'), cell('10 AM')), row(cell('Friday'), cell('7 PM', `<a:tcPr anchor="ctr">${color('FFFF00')}</a:tcPr>`)), row(cell('Monday'), cell('6 AM')))]
    })
    const { cells, rows, lines } = only(slide, 'table')
    expect(rows[1]).toEqual(['Sunday', '10 AM'])
    expect(cells.map((c) => (c.fill?.kind === 'color' ? c.fill.color : null))).toEqual(['#004080', '#004080', '#eeeeee', '#eeeeee', null, '#ffff00', '#eeeeee', '#eeeeee'])
    expect(cells[0]!.paragraphs[0]!.runs[0]).toMatchObject({ bold: true, color: '#fffaf0' })
    expect(cells[2]!.paragraphs[0]!.runs[0]).toMatchObject({ color: '#111827' })
    expect(cells[5]!.anchor).toBe('middle')
    // The heading's foot, then the band's, then the head and foot of the second one: the row between has none of its own.
    const across = lines.filter((l) => l.box.w > l.box.h && l.box.x === 0)
    expect(across.map((l) => [Math.round((l.box.y + l.box.h / 2) / 476250), l.color, l.box.h])).toEqual([
      [1, '#ffffff', 38100],
      [2, '#888888', 12700],
      [3, '#888888', 12700],
      [4, '#888888', 12700]
    ])
  })

  it('draws a line a cell has itself, on whichever side of it', () => {
    const slide = first({
      more: { 'ppt/tableStyles.xml': STYLE },
      slides: [table(row(cell('Day', `<a:tcPr><a:lnB w="12700"><a:noFill/></a:lnB></a:tcPr>`), cell('Time')), row(cell('Sunday'), cell('10 AM', `<a:tcPr><a:lnT w="19050">${color('FF0000')}</a:lnT></a:tcPr>`)))]
    })
    const { cells, lines } = only(slide, 'table')
    const foot = cells[0]!.box.y + cells[0]!.box.h
    const under = lines.filter((l) => l.box.w > l.box.h && Math.abs(l.box.y + l.box.h / 2 - foot) < 1)
    // None under the first heading, which says so; under the second, the one the cell below it has.
    expect(under.map((l) => [l.box.x, l.color, l.box.h])).toEqual([[cells[1]!.box.x, '#ff0000', 19050]])
  })

  it('draws SmartArt as PowerPoint last did, with the words of a shape on its head the right way up', () => {
    const DSP = 'xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram"'
    const slide = first({
      rels: [['rId3', 'diagramData', '../diagrams/data1.xml'], ['rId8', 'diagramDrawing', '../diagrams/drawing1.xml']],
      more: {
        'ppt/diagrams/data1.xml': `<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" ${NS} ${DSP}><dgm:ptLst><dgm:pt modelId="{1}"><dgm:t><a:bodyPr/>${para('Seek')}</dgm:t></dgm:pt></dgm:ptLst>
          <dgm:extLst><a:ext uri="x"><dsp:dataModelExt relId="rId8" minVer="x"/></a:ext></dgm:extLst></dgm:dataModel>`,
        'ppt/diagrams/drawing1.xml': `<dsp:drawing ${DSP} ${NS}><dsp:spTree><dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>
          <dsp:sp modelId="{1}"><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>${xfrm(0, 0, 600, 150, 'rot="10800000"')}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${color('004080')}</dsp:spPr>
            <dsp:txBody><a:bodyPr ${NO_ROOM} anchor="ctr"/><a:lstStyle/>${para('Seek', '<a:rPr sz="1600"/>')}</dsp:txBody><dsp:txXfrm rot="-10800000"><a:off x="635000" y="0"/><a:ext cx="2540000" cy="952500"/></dsp:txXfrm></dsp:sp></dsp:spTree></dsp:drawing>`
      },
      slides: [frame(`<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rId3"/></a:graphicData>`)]
    })
    const [under, words] = only(slide, 'diagram').shapes!
    expect(under).toMatchObject({ kind: 'figure', rotation: 180 })
    expect(words).toMatchObject({ kind: 'text', box: { x: 635000, y: 0, w: 2540000, h: 952500 }, insets: { l: 0, t: 0, r: 0, b: 0 } })
    expect(words!.rotation).toBeUndefined()
    expect(slide.text).toBe('Seek')
  })

  it('counts the charts, which only PowerPoint draws', () => {
    const chart = frame('<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/>')
    expect(first({ slides: [chart + chart] }).charts).toBe(2)
  })
})

/* ------------------------------------------------------------ what is made of it */

let folder = ''
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'autosermon-pptx-look-'))
})
afterAll(() => rm(folder, { recursive: true, force: true }))
beforeEach(() => {
  filed.length = 0
  office.render.mockReset().mockResolvedValue(null)
  office.save.mockReset().mockResolvedValue(false)
  office.read.mockReset().mockResolvedValue(null)
})

const saved = async (made: Made | Uint8Array, name = 'Sunday.pptx'): Promise<string> => {
  const path = join(folder, name)
  await writeFile(path, made instanceof Uint8Array ? made : deckOf(made))
  return path
}
const built = async (made: Made): Promise<Slide> => (await importPresentation(await saved(made), 'slides')).item!.slides[0]!
const texts = (slide: Slide): TextLayer[] => slide.layers.filter((l): l is TextLayer => l.kind === 'text')
const rounded = ({ rect }: Layer): number[] => [rect.x, rect.y, rect.w, rect.h].map(Math.round)

const WORDS = 'Trust in the Lord with all your heart always'

describe('importing as images', () => {
  const made: Made = { slides: [shape(xfrm(0, 0, 900, 200), para(WORDS)), shape(xfrm(0, 0, 900, 200), para('Backup')), shape(xfrm(0, 0, 900, 200), para(WORDS))], hidden: [1], notes: 'Wait here.' }

  it('makes each shown slide the picture PowerPoint drew of it', async () => {
    office.render.mockImplementation(async (_file: string, dir: string) => {
      const images = [1, 2, 3].map((n) => join(dir, `slide${n}.png`))
      for (const image of images) await writeFile(image, 'png')
      return { images, hidden: [false, true, false] }
    })
    const { item, warnings, drawnBy } = await importPresentation(await saved(made))
    expect(drawnBy).toBe('powerpoint')
    expect(warnings).toEqual(['Sunday.pptx: 1 hidden slide was left out.'])
    expect(item).toMatchObject({ kind: 'presentation', name: 'Sunday', tags: ['powerpoint'] })
    expect(item!.slides).toHaveLength(2)
    const [slide] = item!.slides
    expect(slide!.background).toEqual({ type: 'solid', value: '#000000' })
    expect(slide!.layers).toHaveLength(1)
    expect(slide!.layers[0]).toMatchObject({ kind: 'image', fit: 'contain', assetId: 'Sunday — slide 1.png', rect: { x: 0, y: 0, w: 1920, h: 1080 } })
    expect(slide!.notes).toBe(`${WORDS}\n\nWait here.`)
    // The deck's pictures are its own, not for the media dock.
    expect(filed.every((f) => f.internal)).toBe(true)
  })

  it('builds the slides, and says so, where there is no PowerPoint', async () => {
    const { item, warnings, drawnBy } = await importPresentation(await saved(made))
    expect(drawnBy).toBe('file')
    expect(texts(item!.slides[0]!)[0]!.text).toBe(WORDS)
    expect(warnings).toContain('Sunday.pptx: imported without PowerPoint. Check fonts and pictures before the service.')
  })
})

describe('a deck of another shape', () => {
  const words = shape(xfrm(100, 100, 900, 200), para(WORDS), { body: `<a:bodyPr ${NO_ROOM}/>` })
  const drawn = (): void => {
    office.render.mockImplementation(async (_file: string, dir: string) => {
      const image = join(dir, 'slide1.png')
      await writeFile(image, 'png')
      return { images: [image], hidden: [false] }
    })
  }

  it('wider than a screen keeps its shape, for the LED wall it was made for', async () => {
    const slide = await built({ slides: [words + shape(`${xfrm(0, 980, 3840, 100)}<a:prstGeom prst="rect"/>${color('112233')}`)], size: [3840, 1080] })
    expect(slide.size).toEqual({ width: 3840, height: 1080 })
    expect(slide.layers.find((l) => l.kind === 'shape')?.rect).toEqual({ x: 0, y: 980, w: 3840, h: 100 })
    expect(Math.round(texts(slide)[0]!.rect.x)).toBeGreaterThan(80)
    // Its pictures are drawn as wide as the slides are.
    drawn()
    const { item } = await importPresentation(await saved({ slides: [words], size: [3840, 1080] }))
    expect(office.render.mock.calls[0]?.[2]).toBe(3840)
    expect(item!.slides[0]).toMatchObject({ size: { width: 3840, height: 1080 }, layers: [{ kind: 'image', rect: { x: 0, y: 0, w: 3840, h: 1080 } }] })
  })

  it('upright, too', async () => {
    expect((await built({ slides: [words], size: [1080, 1920] })).size).toEqual({ width: 1080, height: 1920 })
  })

  it('4:3 stays on the usual slide, in the middle of it', async () => {
    const slide = await built({ slides: [shape(`${xfrm(0, 0, 1440, 1080)}<a:prstGeom prst="rect"/>${color('112233')}`)], size: [1440, 1080] })
    expect(slide.size).toBeUndefined()
    expect(slide.layers[0]!.rect).toEqual({ x: 240, y: 0, w: 1440, h: 1080 })
    drawn()
    const { item } = await importPresentation(await saved({ slides: [words], size: [1440, 1080] }))
    expect(office.render.mock.calls[0]?.[2]).toBe(1920)
    expect(item!.slides[0]!.size).toBeUndefined()
  })

  it('one that cannot be read is not given to PowerPoint', async () => {
    const { item, warnings } = await importPresentation(await saved(new Uint8Array([1, 2, 3]), 'Broken.pptx'))
    expect(item).toBeNull()
    expect(warnings).toHaveLength(1)
    expect(office.render).not.toHaveBeenCalled()
  })
})

describe('importing as text only', () => {
  it('keeps the words of each shown slide, and leaves out the slides with none', async () => {
    const path = await saved({
      slides: [shape(xfrm(0, 0, 900, 200), para('Be still'), { ph: TITLE }) + shape(xfrm(0, 300, 900, 200), para(WORDS)), '', shape(xfrm(0, 0, 900, 200), para('Backup'))],
      hidden: [2],
      notes: 'Pause.'
    })
    const { item, warnings } = await importPresentation(path, 'text')
    expect(office.render).not.toHaveBeenCalled()
    expect(item!.slides).toHaveLength(1)
    expect(item!.slides[0]!.layers).toHaveLength(1)
    expect(texts(item!.slides[0]!)[0]!.text).toBe(`Be still\n${WORDS}`)
    expect(item!.slides[0]).toMatchObject({ title: 'Be still', notes: `Be still\n${WORDS}\n\nPause.` })
    expect(warnings).toEqual(['Sunday.pptx: 1 slide with no text was left out.', 'Sunday.pptx: 1 hidden slide was left out.'])
  })

  it('reads the words of a slide that is a picture of them', async () => {
    office.read.mockImplementation(async ([path]: string[]) => new Map([[path, { text: WORDS, headline: 'Trust' }]]))
    const path = await saved({
      rels: [['rId6', 'image', '../media/slide.png']],
      more: { 'ppt/media/slide.png': 'png' },
      slides: [picture(xfrm(0, 0, 1920, 1080), '<a:blip r:embed="rId6"/>')]
    })
    const { item } = await importPresentation(path, 'text')
    expect(texts(item!.slides[0]!)[0]!.text).toBe(WORDS)
    expect(item!.slides[0]!.title).toBe('Trust')
  })
})

describe('importing an old .ppt', () => {
  it('builds its slides from the copy PowerPoint saves, and draws nothing', async () => {
    office.save.mockImplementation(async (_file: string, copy: string) => {
      await writeFile(copy, deckOf({ slides: [shape(xfrm(0, 0, 900, 200), para(WORDS))] }))
      return true
    })
    const path = await saved(new Uint8Array([0xd0, 0xcf]), 'Old.ppt')
    for (const as of ['slides', 'text'] as const) {
      const { item, warnings } = await importPresentation(path, as)
      expect(texts(item!.slides[0]!)[0]!.text).toBe(WORDS)
      expect(warnings).toEqual([])
    }
    expect(office.render).not.toHaveBeenCalled()
  })

  it('says what to do when there is no PowerPoint to read it', async () => {
    const path = await saved(new Uint8Array([0xd0, 0xcf]), 'Old.ppt')
    const { item, warnings } = await importPresentation(path, 'slides')
    expect(item).toBeNull()
    expect(warnings).toEqual(['Old.ppt: this PowerPoint format cannot be opened. Save it as .pptx and import it again.'])
  })
})

describe('importing as editable slides', () => {
  it('asks PowerPoint for nothing, and says what it could not make', async () => {
    const chart = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Chart 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="6350000" cy="1905000"/></p:xfrm>
      <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>`
    const { warnings, drawnBy } = await importPresentation(await saved({ slides: [shape(xfrm(0, 0, 900, 200), para(WORDS)) + chart] }), 'slides')
    expect(office.render).not.toHaveBeenCalled()
    expect(drawnBy).toBe('file')
    expect(warnings).toEqual(['Sunday.pptx: 1 chart was left out. Import as images to include it.'])
  })

  it('keeps the deck’s design on a screen with a theme, which the words alone take from the theme', async () => {
    const made: Made = { slides: [shape(xfrm(0, 0, 900, 200), para(WORDS))] }
    expect((await built(made)).ownLook).toBe(true)
    const { item } = await importPresentation(await saved(made), 'text')
    expect(item!.slides[0]).not.toHaveProperty('ownLook')
  })

  it('sets words at their size, in their face and where they were', async () => {
    const slide = await built({
      slides: [
        shape(xfrm(100, 200, 900, 300), para('Amazing grace', `<a:rPr sz="4800" b="1" spc="480">${color('0000FF')}<a:latin typeface="Arial"/></a:rPr>`, '<a:pPr algn="r"/>'), {
          body: `<a:bodyPr ${NO_ROOM} anchor="t"/>`
        })
      ]
    })
    const [text] = texts(slide)
    expect(text!.style).toMatchObject({ fontFamily: 'Arial', fontSize: 96, fontWeight: 700, color: '#0000ff', align: 'right', verticalAlign: 'top', lineHeight: 1.2, letterSpacing: 0.1, boxBackground: null })
    // The words keep to the right edge of their box, whatever room is added for them.
    expect(Math.round(text!.rect.x + text!.rect.w)).toBe(1000)
    expect(slide.background).toEqual({ type: 'solid', value: '#fffaf0' })
  })

  it('names a face and its weight apart, as Canva’s decks do not', async () => {
    const face = async (name: string): Promise<unknown[]> => {
      const [text] = texts(await built({ slides: [shape(xfrm(0, 0, 900, 200), para('Hope', `<a:rPr><a:latin typeface="${name}"/></a:rPr>`))] }))
      return [text!.style.fontFamily, text!.style.fontWeight, text!.style.italic]
    }
    expect(await face('Montserrat Semi-Bold Italics')).toEqual(['Montserrat', 600, true])
    // Windows lists a light face by its own name.
    expect(await face('Poppins Light')).toEqual(['Poppins Light', 300, false])
    expect(await face('Arimo Bold')).toEqual(['Arial', 700, false])
    expect(await face('Georgia')).toEqual(['Georgia', 400, false])
  })

  it('counts the space under the last line only where the deck says so', async () => {
    const top = async (attrs: string): Promise<number> => {
      const words = para('Selah', '<a:rPr sz="1800"/>', '<a:pPr><a:spcAft><a:spcPts val="1200"/></a:spcAft></a:pPr>')
      const [text] = texts(await built({ slides: [shape(xfrm(0, 0, 900, 200), words, { body: `<a:bodyPr ${NO_ROOM} anchor="ctr" ${attrs}/>` })] }))
      return text!.rect.y + text!.rect.h / 2
    }
    // Twelve points are 24 pixels, half of them over the middle.
    expect((await top('')) - (await top('spcFirstLastPara="1"'))).toBeCloseTo(12, 0)
  })

  it('makes a filled box and its words one layer, and a turned one two that turn together', async () => {
    const round = `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 25000"/></a:avLst></a:prstGeom>${color('004080')}`
    const words = para('Give', `<a:rPr sz="2400">${color('FFFFFF')}</a:rPr>`, '<a:pPr algn="ctr"/>')
    const one = await built({ slides: [shape(xfrm(100, 100, 400, 200) + round, words, { body: '<a:bodyPr anchor="ctr"/>' })] })
    expect(one.layers).toHaveLength(1)
    expect(one.layers[0]).toMatchObject({ kind: 'text', text: 'Give', rect: { x: 100, y: 100, w: 400, h: 200 }, style: { boxBackground: '#004080', boxRadius: 50, verticalAlign: 'middle' } })
    // With a border it is a shape, half of its border outside the box, and words over it.
    const two = await built({ slides: [shape(`${xfrm(100, 100, 400, 200, 'rot="2700000"')}${round}<a:ln w="12700">${color('FF0000')}</a:ln>`, words, { body: '<a:bodyPr anchor="ctr"/>' })] })
    expect(two.layers.map((l) => [l.kind, l.rotation])).toEqual([['shape', 45], ['text', 45]])
    expect(two.layers[0]).toMatchObject({ shape: 'rounded', fill: '#004080', stroke: { width: 2, color: '#ff0000' }, radius: 51 })
    expect(rounded(two.layers[0]!)).toEqual([99, 99, 402, 202])
  })

  it('makes a heading and small print in one box a layer each', async () => {
    const slide = await built({
      slides: [shape(xfrm(0, 0, 1200, 600), para('Giving', '<a:rPr sz="6000" b="1"/>') + para(WORDS, '<a:rPr sz="2000"/>'), { body: `<a:bodyPr ${NO_ROOM}/>` })]
    })
    const [head, small] = texts(slide)
    expect([head!.style.fontSize, small!.style.fontSize]).toEqual([120, 40])
    expect([head!.text, small!.text]).toEqual(['Giving', WORDS])
    expect(small!.rect.y).toBeGreaterThan(head!.rect.y + 120)
  })

  it('keeps a second colour in a box, but not on a word that is also there in the first', async () => {
    const red = `<a:rPr sz="2000">${color('FF0000')}</a:rPr>`
    const black = `<a:rPr sz="2000">${color('000000')}</a:rPr>`
    const tint = async (...runs: string[]): Promise<unknown[]> => {
      const [text] = texts(await built({ slides: [shape(xfrm(0, 0, 1500, 300), `<a:p>${runs.join('')}</a:p>`)] }))
      return [text!.style.color, text!.highlights, text!.style.highlightColor]
    }
    expect(await tint(run('The Lord is my shepherd, I shall not want. ', black), run('Psalm 23', red))).toEqual(['#000000', ['Psalm 23'], '#ff0000'])
    const [, twice] = await tint(run('Grace upon grace, and all of it is grace to us. ', black), run('grace', red))
    expect(twice).toEqual([])
  })

  it('makes points a list, with the lines left empty between plain ones kept', async () => {
    const point = (text: string): string => para(text, '<a:rPr sz="2000"/>', '<a:pPr marL="342900" indent="-342900"><a:buChar char="•"/></a:pPr>')
    const [list] = texts(await built({ slides: [shape(xfrm(0, 0, 1200, 400), point('Pray') + point('Give') + point('Fast'))] }))
    expect(list).toMatchObject({ text: 'Pray\nGive\nFast', style: { list: 'bullet' } })
    const plain = (text: string): string => para(text, '<a:rPr sz="2000"/>', '<a:pPr><a:buNone/></a:pPr>')
    const [verse] = texts(await built({ slides: [shape(xfrm(0, 0, 1200, 400), `${plain('Pray')}<a:p><a:endParaRPr sz="2000"/></a:p>${plain('Give')}`)] }))
    expect(verse).toMatchObject({ text: 'Pray\n\nGive', style: { list: 'none' } })
  })

  it('makes a line a thin bar, turned the way it runs, with its arrowhead', async () => {
    const connector = (ln: string): string =>
      `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="9" name="Line 1"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(100, 100, 300, 400)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>${ln}</p:spPr></p:cxnSp>`
    const plain = await built({ slides: [connector(`<a:ln w="25400">${color('FF0000')}</a:ln>`)] })
    const [bar] = plain.layers as ShapeLayer[]
    expect(plain.layers).toHaveLength(1)
    expect(bar).toMatchObject({ kind: 'shape', shape: 'rectangle', fill: '#ff0000' })
    expect([Math.round(bar!.rect.w), Math.round(bar!.rect.h), Math.round(bar!.rotation)]).toEqual([500, 4, 53])
    const pointed = await built({ slides: [connector(`<a:ln w="25400">${color('FF0000')}<a:tailEnd type="triangle"/></a:ln>`)] })
    expect((pointed.layers as ShapeLayer[]).map((l) => l.shape).sort()).toEqual(['rectangle', 'triangle'])
  })

  it('draws an outline the app has no shape for, and gradients as they run', async () => {
    const slide = await built({
      slides: [
        shape(`${xfrm(0, 0, 200, 200)}<a:prstGeom prst="hexagon"><a:avLst/></a:prstGeom>${color('00FF00')}`) +
          shape(`${xfrm(300, 0, 200, 200)}<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="203040"/></a:gs><a:gs pos="100000"><a:srgbClr val="304050"/></a:gs></a:gsLst><a:lin ang="0"/></a:gradFill>`)
      ]
    })
    const [hexagon, circle] = slide.layers
    expect(hexagon!.kind).toBe('image')
    expect(filed.find((f) => f.name.endsWith('.svg'))?.text).toContain('#00ff00')
    expect(circle).toMatchObject({ kind: 'shape', shape: 'ellipse', fill: 'linear-gradient(90deg, #203040, #304050)' })
  })

  it('crops a picture as the deck does, and rounds one in a rounded frame', async () => {
    const media = { rels: [['rId6', 'image', '../media/photo.jpg']] as Rel[], more: { 'ppt/media/photo.jpg': 'jpg' } }
    const whole = await built({ ...media, slides: [picture(xfrm(0, 0, 800, 600), '<a:blip r:embed="rId6"/><a:stretch><a:fillRect/></a:stretch>')] })
    expect(whole.layers[0]).toMatchObject({ kind: 'image', fit: 'fill' })
    // The right half of an 800 × 600 photo, in a frame of its shape: twice what fits it whole, moved half a frame left.
    const half = await built({ ...media, slides: [picture(`${xfrm(0, 0, 400, 600)}<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 10000"/></a:avLst></a:prstGeom>`, '<a:blip r:embed="rId6"/><a:srcRect l="50000"/><a:stretch><a:fillRect/></a:stretch>')] })
    expect(half.layers[0]).toMatchObject({ kind: 'image', fit: 'custom', crop: { scale: 2, x: -50, y: 0 }, radius: 40 })
  })

  it('plays a video as a video', async () => {
    const slide = await built({
      rels: [['rId6', 'image', '../media/poster.png'], ['rId7', 'video', '../media/film.mp4']],
      more: { 'ppt/media/poster.png': 'png', 'ppt/media/film.mp4': 'mp4' },
      slides: [picture(xfrm(0, 0, 1920, 1080), '<a:blip r:embed="rId6"/>', '<a:videoFile r:link="rId7"/>', 'Film')]
    })
    expect(slide.layers).toHaveLength(1)
    expect(slide.layers[0]).toMatchObject({ kind: 'video', assetId: 'Sunday film.mp4', autoplay: true, rect: { x: 0, y: 0, w: 1920, h: 1080 } })
  })

  it('puts the layout’s pictures under the slide’s own, and shares one picture between slides', async () => {
    const path = await saved({
      layout: picture(xfrm(1700, 40, 160, 90), '<a:blip r:embed="rId5"/>', '', 'Logo'),
      layoutRels: [['rId5', 'image', '../media/logo.png']],
      more: { 'ppt/media/logo.png': 'png' },
      slides: [shape(xfrm(0, 0, 900, 200), para(WORDS)), shape(xfrm(0, 0, 900, 200), para(WORDS))]
    })
    const { item } = await importPresentation(path, 'slides')
    for (const slide of item!.slides) {
      expect(slide.layers.map((l) => l.kind)).toEqual(['image', 'text'])
      expect(slide.layers[0]!.name).toBe('Logo')
      expect(rounded(slide.layers[0]!)).toEqual([1700, 40, 160, 90])
    }
    expect(filed.map((f) => f.name)).toEqual(['Sunday logo.png'])
  })

  it('ends a box’s empty room where the next words start, so words in a wider face shrink and do not run over them', async () => {
    const slide = await built({
      slides: [
        shape(xfrm(0, 0, 900, 500), para('Heading', '<a:rPr sz="4000"/>'), { body: `<a:bodyPr ${NO_ROOM}/>` }) +
          shape(xfrm(0, 150, 900, 300), para(WORDS, '<a:rPr sz="2000"/>'), { body: `<a:bodyPr ${NO_ROOM}/>` })
      ]
    })
    const [head, body] = texts(slide)
    expect(head!.rect.y + head!.rect.h).toBeLessThanOrEqual(body!.rect.y + 1)
  })
})
