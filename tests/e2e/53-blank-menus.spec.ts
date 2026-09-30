/**
 * Right-clicking the empty space.
 *
 * Every list in the app answered a right-click on a row and ignored a
 * right-click on the space around it — which is exactly where an operator
 * clicks when what they want is to ADD something, because there is no row to
 * aim at yet.
 */
import { expect, test } from '@playwright/test'
import { goTo, launch, type Harness } from './helpers'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'service')
  await h.page.waitForTimeout(400)
})
test.afterAll(async () => {
  await h?.close()
})

const menu = () => h.page.locator('[role="menu"]')

/** Right-clicks a container's own padding, well away from any child row. */
async function rightClickBlank(selector: string): Promise<void> {
  const box = await h.page.locator(selector).first().boundingBox()
  expect(box, `${selector} is not on screen`).not.toBeNull()
  // Bottom-left inset: inside the container, below the last row.
  await h.page.mouse.click(box!.x + 6, box!.y + box!.height - 8, { button: 'right' })
  await h.page.waitForTimeout(300)
}

test('the folders and playlists offer a menu on their empty space', async () => {
  await h.page.getByRole('tab', { name: 'Library', exact: true }).click()
  await h.page.waitForTimeout(300)
  await rightClickBlank('[data-library-region="top"]')

  await expect(menu(), 'right-clicking the empty space by the folders offered nothing').toBeVisible()
  await expect(menu()).toContainText('New folder')
  await expect(menu()).toContainText('New playlist')
  await expect(menu(), 'the thing an operator wants there is to add something').toContainText('Add content')
  await h.page.keyboard.press('Escape')
})

test('the item list offers a menu on its empty space', async () => {
  // The running order is what the list opens on.
  await expect(h.page.locator('[data-library-region="bottom"]')).toHaveAttribute('data-shows', 'playlist')
  await rightClickBlank('[data-library-region="bottom"]')

  await expect(menu(), 'right-clicking the empty item list offered nothing').toBeVisible()
  await expect(menu()).toContainText('Add content')
  await expect(menu(), 'a running order takes a heading').toContainText('Section heading')
  await h.page.keyboard.press('Escape')
})

test('the media dock offers a menu on its empty space', async () => {
  await rightClickBlank('[data-media-dock] [class*="dockEmpty"], [data-media-dock] [class*="dockGrid"]')

  await expect(menu(), 'right-clicking the empty dock offered nothing').toBeVisible()
  await expect(menu()).toContainText('Add media')
  await expect(menu()).toContainText('New shelf')
  await h.page.keyboard.press('Escape')
})

test('the slide deck still answers a right-click on its background', async () => {
  // This one already worked; it is here so a future change cannot quietly
  // take it away while the new ones are being added.
  const box = await h.page.locator('[data-tour="slides"]').first().boundingBox()
  await h.page.mouse.click(box!.x + box!.width - 12, box!.y + box!.height - 12, { button: 'right' })
  await h.page.waitForTimeout(300)
  await expect(menu(), 'the slide deck lost its background menu').toBeVisible()
  await h.page.keyboard.press('Escape')
})
