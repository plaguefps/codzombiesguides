import { expect, test } from "./test"

const source = "/content/totenreich/totenreich-hidden-power-ups-max-ammo.webp"

const variant = "/content/totenreich/totenreich-hidden-power-ups-max-ammo-1200.webp"

const caption = "Fishery Island - on top of the stick hut in front of Juggernog"

for (const { width, deviceScaleFactor, touch, expected } of [
	{ width: 1440, deviceScaleFactor: 1, touch: false, expected: source },
	// A mouse can zoom the picture, which needs the full file at any width.
	{ width: 800, deviceScaleFactor: 1, touch: false, expected: source },
	{ width: 1201, deviceScaleFactor: 1, touch: true, expected: source },
	{ width: 1200, deviceScaleFactor: 2, touch: true, expected: variant },
	{ width: 800, deviceScaleFactor: 1, touch: true, expected: variant },
]) {
	const pointer = touch ? "touch" : "a mouse"

	test.describe(`expanded guide image at ${width}px and DPR ${deviceScaleFactor} with ${pointer}`, () => {
		test.use({
			viewport: { width, height: 900 },
			deviceScaleFactor,
			...(touch && { isMobile: true, hasTouch: true }),
		})

		test("loads the resolution selected for the viewport when opening and resizing", async ({
			page,
			browserName,
		}) => {
			test.skip(touch && browserName !== "chromium", "The others report a mouse even as a phone")
			await page.goto("/side-quests/black-ops-7/totenreich/hidden-power-ups-totenreich")
			await expect(
				page.getByRole("heading", { name: "Hidden Power-Ups", exact: true }).first(),
			).toBeVisible()
			await expect(async () => {
				await page.getByRole("button", { name: caption, exact: true }).click()
				await expect(page.getByRole("dialog", { name: caption, exact: true })).toBeVisible()
			}).toPass()

			const image = page.getByRole("dialog", { name: caption, exact: true }).locator("img")
			await expect(image).toBeVisible()
			await expect
				.poll(() => image.evaluate((img: HTMLImageElement) => URL.parse(img.currentSrc)?.pathname))
				.toBe(expected)

			await page.setViewportSize({ width: 1440, height: 900 })
			await expect
				.poll(() => image.evaluate((img: HTMLImageElement) => URL.parse(img.currentSrc)?.pathname))
				.toBe(source)

			await page.setViewportSize({ width: 1200, height: 900 })
			await expect
				.poll(() => image.evaluate((img: HTMLImageElement) => URL.parse(img.currentSrc)?.pathname))
				.toBe(touch ? variant : source)
		})
	})
}
