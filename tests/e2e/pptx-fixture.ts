/**
 * A PowerPoint deck with pictures in it, written from scratch.
 *
 * tests/e2e/fixtures/faith-sermon.pptx has no pictures of its own, so built
 * without PowerPoint it brings no media in at all, and the question of where
 * a deck's pictures go never comes up. This one has a picture as its slide
 * background and another placed on the slide, which is what a church's
 * announcement deck looks like. Its slide has enough words that nothing is
 * read off the pictures, so the import stays quick and needs no OCR.
 *
 * The XML is the minimum src/main/services/docs/pptx.ts reads, the same shape
 * tests/unit/pptx.test.ts builds.
 */
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { strToU8, zipSync } from 'fflate'

/* ------------------------------------------------------------ pictures */

const CRC = ((): Int32Array => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

const crc32 = (buf: Buffer): number => {
  let c = -1
  for (const byte of buf) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

const chunk = (type: string, data: Buffer): Buffer => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

/** A decodable RGB PNG of w x h in one colour. */
export const solidPng = (w: number, h: number, rgb: [number, number, number]): Buffer => {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const stride = 1 + w * 3
  const raw = Buffer.alloc(h * stride)
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) raw.set(rgb, y * stride + 1 + x * 3)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/* ------------------------------------------------------------ the deck */

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

const rels = (list: Array<[string, string, string]>): string =>
  `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`)
    .join('')}</Relationships>`

export interface PictureDeck {
  /** The slide background, as its bytes: what the import keeps for it. */
  background: Buffer
  /** The picture placed on the slide. */
  picture: Buffer
}

/**
 * Writes a one-slide deck to `path`: a background picture, a placed picture
 * and a title. The pictures' bytes are returned so a test can import the very
 * same file itself.
 */
export const writePictureDeck = (path: string, title: string): PictureDeck => {
  const background = solidPng(64, 36, [30, 60, 120])
  const picture = solidPng(40, 30, [200, 120, 40])
  const files: Record<string, string> = {
    'ppt/presentation.xml': `<?xml version="1.0"?><p:presentation ${NS}>
      <p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst>
      <p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([['rId2', 'slide', 'slides/slide1.xml']]),
    'ppt/slides/slide1.xml': `<?xml version="1.0"?><p:sld ${NS}><p:cSld>
      <p:bg><p:bgPr><a:blipFill><a:blip r:embed="rId8"/></a:blipFill></p:bgPr></p:bg><p:spTree>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US"/><a:t>${title}</a:t></a:r></a:p></p:txBody></p:sp>
      <p:pic><p:nvPicPr><p:cNvPr id="3" name="Flyer"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
        <p:blipFill><a:blip r:embed="rId9"/></p:blipFill>
        <p:spPr><a:xfrm><a:off x="6000000" y="2000000"/><a:ext cx="4000000" cy="3000000"/></a:xfrm></p:spPr></p:pic>
    </p:spTree></p:cSld></p:sld>`,
    'ppt/slides/_rels/slide1.xml.rels': rels([
      ['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      ['rId8', 'image', '../media/image1.png'],
      ['rId9', 'image', '../media/image2.png']
    ]),
    'ppt/slideLayouts/slideLayout1.xml': `<?xml version="1.0"?><p:sldLayout ${NS}><p:cSld><p:spTree>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="838200" y="365125"/><a:ext cx="10515600" cy="1325563"/></a:xfrm></p:spPr></p:sp>
    </p:spTree></p:cSld></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
    'ppt/slideMasters/slideMaster1.xml': `<?xml version="1.0"?><p:sldMaster ${NS}><p:cSld>
      <p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></p:bgPr></p:bg><p:spTree/></p:cSld>
      <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1"/>
      <p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle>
        <p:bodyStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr></p:bodyStyle></p:txStyles></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['rId1', 'theme', '../theme/theme1.xml']]),
    'ppt/theme/theme1.xml': `<?xml version="1.0"?><a:theme ${NS}><a:themeElements><a:clrScheme name="Church">
      <a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="E5E7EB"/></a:lt2>
      <a:accent1><a:srgbClr val="C0392B"/></a:accent1></a:clrScheme></a:themeElements></a:theme>`
  }
  const zip: Record<string, Uint8Array> = {}
  for (const [name, text] of Object.entries(files)) zip[name] = strToU8(text)
  zip['ppt/media/image1.png'] = new Uint8Array(background)
  zip['ppt/media/image2.png'] = new Uint8Array(picture)
  writeFileSync(path, zipSync(zip))
  return { background, picture }
}
