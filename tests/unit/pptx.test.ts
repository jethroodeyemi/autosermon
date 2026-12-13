/**
 * Reading a PowerPoint file: the slides in the order the deck shows them, what
 * each one says, and where its boxes sit.
 *
 * Built here rather than taken from a church's deck, so every case the reader
 * handles is in front of the test: a title that inherits its place from the
 * layout, a text box inside a group, a picture, a table, a hidden slide, a
 * theme colour, and speaker notes.
 */
import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { notesFor, readPptx } from '../../src/main/services/docs/pptx'

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

const rels = (list: Array<[string, string, string]>): string =>
  `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`)
    .join('')}</Relationships>`

const para = (text: string, extra = ''): string => `<a:p>${extra}<a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r></a:p>`

const deck = (): Uint8Array => {
  const files: Record<string, string> = {
    'ppt/presentation.xml': `<?xml version="1.0"?><p:presentation ${NS}>
      <p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/><p:sldId id="258" r:id="rId4"/><p:sldId id="259" r:id="rId5"/></p:sldIdLst>
      <p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    // The zip names are not the order: slide2.xml is shown first.
    'ppt/_rels/presentation.xml.rels': rels([
      ['rId2', 'slide', 'slides/slide1.xml'],
      ['rId3', 'slide', 'slides/slide2.xml'],
      ['rId4', 'slide', 'slides/slide3.xml'],
      ['rId5', 'slide', 'slides/slide4.xml']
    ]),
    // SmartArt, as the 6 May deck had it: the slide names the diagram's data, which holds the words.
    'ppt/slides/slide4.xml': `<?xml version="1.0"?><p:sld ${NS}><p:cSld><p:spTree>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr/><p:txBody><a:bodyPr/>${para('Paul’s Journey to a New Heart and New Desires')}</p:txBody></p:sp>
      <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Diagram 3"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="1000000" y="1700000"/><a:ext cx="10000000" cy="4500000"/></p:xfrm>
        <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram">
          <dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rId3" r:lo="rId4" r:qs="rId5" r:cs="rId6"/>
        </a:graphicData></a:graphic></p:graphicFrame>
    </p:spTree></p:cSld></p:sld>`,
    'ppt/slides/_rels/slide4.xml.rels': rels([
      ['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      ['rId3', 'diagramData', '../diagrams/data1.xml']
    ]),
    // The boxes' words, and the points that are not boxes: the document, a connector, the layout's own.
    'ppt/diagrams/data1.xml': `<?xml version="1.0"?><dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" ${NS}><dgm:ptLst>
      <dgm:pt modelId="{0}" type="doc"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:p><a:endParaRPr lang="en-US"/></a:p></dgm:t></dgm:pt>
      <dgm:pt modelId="{1}"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/>${para('1. Zeal Without True Transformation (Old Heart Orientation)')}</dgm:t></dgm:pt>
      <dgm:pt modelId="{2}" type="parTrans" cxnId="{9}"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/>${para('connector')}</dgm:t></dgm:pt>
      <dgm:pt modelId="{3}"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/>${para('2. Divine Interruption (Encounter with Christ)')}</dgm:t></dgm:pt>
      <dgm:pt modelId="{4}" type="pres"><dgm:prSet presName="node"/><dgm:spPr/></dgm:pt>
    </dgm:ptLst></dgm:dataModel>`,
    'ppt/slides/slide2.xml': `<?xml version="1.0"?><p:sld ${NS}><p:cSld><p:spTree>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr/><p:txBody><a:bodyPr/>${para('Faith that moves mountains')}</p:txBody></p:sp>
      <p:grpSp><p:nvGrpSpPr><p:cNvPr id="3" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
        <p:grpSpPr><a:xfrm><a:off x="1000000" y="2000000"/><a:ext cx="2000000" cy="1000000"/><a:chOff x="0" y="0"/><a:chExt cx="1000000" cy="500000"/></a:xfrm></p:grpSpPr>
        <p:sp><p:nvSpPr><p:cNvPr id="4" name="Point"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="100000" y="50000"/><a:ext cx="500000" cy="200000"/></a:xfrm></p:spPr>
          <p:txBody><a:bodyPr anchor="ctr"/><a:p><a:pPr algn="ctr"><a:buChar char="•"/></a:pPr>
            <a:r><a:rPr sz="3200" b="1"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:latin typeface="Georgia"/></a:rPr><a:t>Mark 11:23</a:t></a:r></a:p>
          </p:txBody></p:sp>
      </p:grpSp>
      <p:pic><p:nvPicPr><p:cNvPr id="5" name="Mountain"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
        <p:blipFill><a:blip r:embed="rId9"/></p:blipFill>
        <p:spPr><a:xfrm><a:off x="6000000" y="1000000"/><a:ext cx="4000000" cy="3000000"/></a:xfrm></p:spPr></p:pic>
      <p:sp><p:nvSpPr><p:cNvPr id="6" name="Slide Number"/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum" idx="12"/></p:nvPr></p:nvSpPr>
        <p:spPr/><p:txBody><a:bodyPr/><a:p><a:fld id="x" type="slidenum"><a:t>1</a:t></a:fld></a:p></p:txBody></p:sp>
    </p:spTree></p:cSld></p:sld>`,
    'ppt/slides/_rels/slide2.xml.rels': rels([
      ['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      ['rId9', 'image', '../media/image1.png'],
      ['rId7', 'notesSlide', '../notesSlides/notesSlide1.xml']
    ]),
    'ppt/notesSlides/notesSlide1.xml': `<?xml version="1.0"?><p:notes ${NS}><p:cSld><p:spTree>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr/><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>
      <p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>
        <p:txBody><a:bodyPr/>${para('Tell the story of the fig tree first.')}</p:txBody></p:sp>
    </p:spTree></p:cSld></p:notes>`,
    // Hidden, and second in the deck.
    'ppt/slides/slide1.xml': `<?xml version="1.0"?><p:sld ${NS} show="0"><p:cSld><p:spTree>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="Text"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm></p:spPr>
        <p:txBody><a:bodyPr/>${para('Backup slide')}</p:txBody></p:sp>
    </p:spTree></p:cSld></p:sld>`,
    'ppt/slides/_rels/slide1.xml.rels': rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']]),
    'ppt/slides/slide3.xml': `<?xml version="1.0"?><p:sld ${NS}><p:cSld>
      <p:bg><p:bgPr><a:solidFill><a:srgbClr val="102030"/></a:solidFill></p:bgPr></p:bg><p:spTree>
      <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="500000" y="500000"/><a:ext cx="6000000" cy="2000000"/></p:xfrm>
        <a:graphic><a:graphicData><a:tbl>
          <a:tr><a:tc><a:txBody>${para('Faith')}</a:txBody></a:tc><a:tc><a:txBody>${para('Hebrews 11:1')}</a:txBody></a:tc></a:tr>
          <a:tr><a:tc><a:txBody>${para('Hope &amp; love')}</a:txBody></a:tc><a:tc><a:txBody>${para('1 Corinthians 13:13')}</a:txBody></a:tc></a:tr>
        </a:tbl></a:graphicData></a:graphic></p:graphicFrame>
    </p:spTree></p:cSld></p:sld>`,
    'ppt/slides/_rels/slide3.xml.rels': rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']]),
    'ppt/slideLayouts/slideLayout1.xml': `<?xml version="1.0"?><p:sldLayout ${NS}><p:cSld><p:spTree>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="838200" y="365125"/><a:ext cx="10515600" cy="1325563"/></a:xfrm></p:spPr></p:sp>
    </p:spTree></p:cSld></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
    'ppt/slideMasters/slideMaster1.xml': `<?xml version="1.0"?><p:sldMaster ${NS}><p:cSld>
      <p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></p:bgPr></p:bg><p:spTree/></p:cSld>
      <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1"/>
      <p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle>
        <p:bodyStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr></p:bodyStyle></p:txStyles></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['rId1', 'theme', '../theme/theme1.xml']]),
    'ppt/theme/theme1.xml': `<?xml version="1.0"?><a:theme ${NS}><a:themeElements><a:clrScheme name="Church">
      <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFAF0"/></a:lt1>
      <a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="E5E7EB"/></a:lt2>
      <a:accent1><a:srgbClr val="C0392B"/></a:accent1></a:clrScheme></a:themeElements></a:theme>`
  }
  const zip: Record<string, Uint8Array> = {}
  for (const [name, text] of Object.entries(files)) zip[name] = strToU8(text)
  zip['ppt/media/image1.png'] = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
  return zipSync(zip)
}

describe('reading a PowerPoint file', () => {
  const read = readPptx(deck())

  it('keeps the order the deck shows, not the order of the files', () => {
    expect(read.slides.map((s) => s.title)).toEqual([
      'Faith that moves mountains',
      'Backup slide',
      'Faith · Hebrews 11:1',
      'Paul’s Journey to a New Heart and New Desires'
    ])
    expect(read.slides.map((s) => s.hidden)).toEqual([false, true, false, false])
    expect([read.width, read.height]).toEqual([12192000, 6858000])
  })

  it('reads every word, in reading order, and leaves the slide number out', () => {
    expect(read.slides[0]?.text).toBe('Faith that moves mountains\nMark 11:23')
  })

  it('makes the notes of the slide words and the speaker notes', () => {
    expect(notesFor(read.slides[0]!)).toBe('Faith that moves mountains\nMark 11:23\n\nTell the story of the fig tree first.')
    expect(read.slides[2]?.text).toBe('Faith · Hebrews 11:1\nHope & love · 1 Corinthians 13:13')
  })

  it('places a title where its layout does, and a grouped box on the slide', () => {
    const [title, point, picture] = read.slides[0]!.shapes
    expect(title?.box).toEqual({ x: 838200, y: 365125, w: 10515600, h: 1325563 })
    // Group: offset 1,000,000 × 2,000,000, children at half scale.
    expect(point?.box).toEqual({ x: 1200000, y: 2100000, w: 1000000, h: 400000 })
    expect(picture).toMatchObject({ kind: 'picture', media: 'ppt/media/image1.png' })
    expect(read.part('ppt/media/image1.png')?.[1]).toBe(0x50)
  })

  it('keeps enough of the look to rebuild a slide', () => {
    const [title, point] = read.slides[0]!.shapes
    expect(title).toMatchObject({ kind: 'text', placeholder: 'title', defaultSize: 44 })
    expect(point).toMatchObject({ kind: 'text', anchor: 'middle' })
    const run = point?.kind === 'text' ? point.paragraphs[0] : undefined
    expect(run).toMatchObject({ align: 'center', bullet: true })
    expect(run?.runs[0]).toMatchObject({ size: 32, bold: true, color: '#c0392b', font: 'Georgia' })
  })

  /*
   * SmartArt's words are in the diagram's own part. They are read for the
   * slide to be built from when PowerPoint cannot draw it, and they are among
   * the slide's words the deck is followed by (see readPptx).
   */
  it("reads a SmartArt diagram's boxes, and follows the deck by them", () => {
    const smartArt = read.slides[3]!
    expect(smartArt.shapes[1]).toEqual({
      kind: 'diagram',
      name: 'Diagram 3',
      box: { x: 1000000, y: 1700000, w: 10000000, h: 4500000 },
      lines: ['1. Zeal Without True Transformation (Old Heart Orientation)', '2. Divine Interruption (Encounter with Christ)']
    })
    expect(smartArt.text).toBe(
      'Paul’s Journey to a New Heart and New Desires\n1. Zeal Without True Transformation (Old Heart Orientation)\n2. Divine Interruption (Encounter with Christ)'
    )
  })

  it('finds the background on the slide, or through the master to the theme', () => {
    expect(read.slides[2]?.background).toEqual({ color: '#102030' })
    expect(read.slides[0]?.background).toEqual({ color: '#fffaf0' })
  })

  it('says a file that is not a presentation is not one', () => {
    expect(() => readPptx(zipSync({ 'word/document.xml': strToU8('<w:document/>') }))).toThrow(
      'That file is not a PowerPoint presentation.'
    )
  })
})
