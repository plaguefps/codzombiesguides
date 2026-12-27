import { expect, test } from "./test"

const caption = "Fishery Island - on top of the stick hut in front of Juggernog"

for (const { width, touch } of [
	{ width: 1440, touch: false },
	{ width: 800, touch: false },
	{ width: 800, touch: true },
]) {
	test.describe(`expanded guide image at ${width}px with ${touch ? "touch" : "a mouse"}`, () => {
		test.use({ viewport: { width, height: 900 }, deviceScaleFactor: 1, hasTouch: touch })

		test("loads the full file, which stays sharp when zoomed", async ({ page }) => {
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
				.toBe("/content/totenreich/totenreich-hidden-power-ups-max-ammo.webp")
		})
	})
}
