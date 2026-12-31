import { expect, test } from "./test"

const PAGE = "/main-quests/black-ops-2/origins"

/** 1795 by 561. */
const PICTURE = "origins-fire-puzzle-cipher"

test("draws a guide image in its own shape, and holds that place before it loads", async ({
	page,
}) => {
	const file = `**/*${PICTURE}*`

	// Never answered, so the image stays unloaded.
	await page.route(file, () => {})
	await page.goto(PAGE)

	const image = page.locator(`#body img[src*="${PICTURE}"]`)

	const ratio = () =>
		image.evaluate(element => {
			const { width, height } = element.getBoundingClientRect()

			return width / height
		})

	expect(await ratio()).toBeCloseTo(1795 / 561, 1)

	await page.unroute(file)
	await page.reload()
	await image.scrollIntoViewIfNeeded()
	await expect(image).toHaveJSProperty("complete", true)
	expect(await ratio()).toBeCloseTo(1795 / 561, 1)
})
