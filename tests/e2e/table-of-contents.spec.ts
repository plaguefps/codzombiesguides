import { expectHydrated } from "./helpers/ui"
import { expect, test } from "./test"

test.use({ viewport: { width: 390, height: 844 } })

test("opens the phone's table of contents on the section being read", async ({ page }) => {
	await page.goto("/main-quests/black-ops-6/the-tomb")
	await expectHydrated(page)
	await page.evaluate(() => {
		const headings = [...document.querySelectorAll("#body :is(h2, h3, h4)[id]")]
		window.scrollTo(0, (headings.at(-2)?.getBoundingClientRect().top ?? 0) + window.scrollY - 100)
	})

	const panel = page.locator("#guide-contents-panel")
	await expect(async () => {
		await expect(page.locator('#guide-contents [aria-current="location"]')).toHaveCount(1)
	}).toPass()
	await page.locator('button:has([role="progressbar"])').click()

	await expect(panel.locator('[aria-current="location"]')).toBeInViewport({ ratio: 1 })
})

test("lands on the section picked from the phone's table of contents", async ({ page }) => {
	await page.goto("/main-quests/black-ops-4/dead-of-the-night")
	await expectHydrated(page)
	// Older iPhones lack scroll anchoring, which hides anything that moves the page after the jump.
	await page.addStyleTag({ content: "* { overflow-anchor: none !important }" })

	const bar = page.locator('button:has([role="progressbar"])')
	const panel = page.locator("#guide-contents-panel")

	await bar.click()
	await panel.getByRole("link", { name: "Wine Cellar" }).click()
	await expect(panel).toBeHidden()

	const heading = page.getByRole("heading", { name: "Wine Cellar" })
	const top = (await heading.boundingBox())?.y ?? 0
	const barBox = await bar.boundingBox()

	expect(top).toBeGreaterThanOrEqual((barBox?.y ?? 0) + (barBox?.height ?? 0))
	expect(top).toBeLessThan(200)
})
