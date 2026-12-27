import { expectHydrated } from "./helpers/ui"
import { expect, type Page, test } from "./test"

const text = "This main quest has our crew follow the Twins"

const passage = (page: Page) => page.locator("#body p", { hasText: text }).first()

const button = (page: Page) => page.locator("#passage-feedback")

const imageButton = (page: Page) =>
	page.getByRole("button", { name: "Give feedback on this image" }).first()

const dialog = (page: Page) => page.getByRole("dialog", { name: "Feedback Submission" })

const about = (page: Page, kind: "passage" | "image") =>
	dialog(page).getByRole("group", { name: `About this ${kind}` })

/** Writes a message and sends it, and returns what the server would get. */
const submit = async (page: Page) => {
	await expect(dialog(page).getByLabel("Message")).toBeFocused()
	await page.keyboard.type("A typo")
	const sent = page.waitForRequest("**/api/forms/feedback")
	await dialog(page).getByRole("button", { name: "Submit Feedback" }).click()
	const payload: unknown = (await sent).postDataJSON()
	await expect(dialog(page)).toBeHidden()

	return payload
}

test.beforeEach(async ({ page }) => {
	await page.route("**/api/forms/feedback", route =>
		route.fulfill({ json: { success: true, message: "Thanks!" } }),
	)
	await page.goto("/main-quests/black-ops-7/totenreich", { waitUntil: "domcontentloaded" })
	await expectHydrated(page)
})

test("sends feedback on a paragraph selected with the mouse", async ({ page }) => {
	await passage(page).click({ clickCount: 3 })
	await button(page).click()
	await expect(about(page, "passage")).toContainText(text)

	expect(await submit(page)).toMatchObject({
		feedback: "A typo",
		about: { text: expect.stringContaining(text), headingId: "main-quest" },
		page: "/main-quests/black-ops-7/totenreich",
	})
	await expect(button(page)).toBeFocused()
})

test("opens on the selected text from the keyboard, and on none without a selection", async ({
	page,
}) => {
	await passage(page).getByText("Twins").dblclick()
	await page.keyboard.press("Shift+ArrowRight")
	await expect(button(page)).toBeVisible()
	await page.keyboard.press("f")
	await expect(about(page, "passage")).toContainText("Twins")
	await expect(page.getByRole("dialog")).toHaveCount(1)
	await page.keyboard.press("Escape")
	await expect(dialog(page)).toBeHidden()

	await page.evaluate(() => getSelection()?.removeAllRanges())
	await expect(button(page)).toHaveCount(0)
	await page.keyboard.press("f")
	await expect(dialog(page)).toBeVisible()
	await expect(about(page, "passage")).toHaveCount(0)
})

test("leaves the passage out when asked", async ({ page }) => {
	await passage(page).click({ clickCount: 3 })
	await button(page).click()
	await dialog(page).getByRole("button", { name: "Remove this passage" }).click()
	await expect(about(page, "passage")).toHaveCount(0)
	await dialog(page).getByLabel("Message").focus()

	expect(await submit(page)).toMatchObject({
		feedback: "A typo",
		about: expect.not.objectContaining({ text: expect.anything() }),
	})
})

test("opens without an error after it was closed on an empty message", async ({ page }) => {
	await passage(page).click({ clickCount: 3 })

	for (const _ of ["first", "again"]) {
		await button(page).click()
		await expect(dialog(page).getByLabel("Message")).toBeFocused()
		await expect(dialog(page).getByLabel("Message")).toHaveAttribute("aria-invalid", "false")
		await page.keyboard.press("Escape")
		await expect(dialog(page)).toBeHidden()
	}
})

test("keeps the button by its text as the page scrolls, and takes it away with the selection", async ({
	page,
}) => {
	await passage(page).click({ clickCount: 3 })
	await expect(button(page)).toBeVisible()

	/** How far the button is under the text it is for. */
	const distance = () =>
		passage(page).evaluate(line => {
			const shown = document.querySelector("#passage-feedback")

			return shown === null
				? null
				: Math.round(shown.getBoundingClientRect().top - line.getBoundingClientRect().bottom)
		})

	const before = await distance()
	await page.mouse.wheel(0, 120)
	await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100)
	await expect(button(page)).toBeInViewport()
	expect(await distance()).toBe(before)

	await page.getByRole("heading", { name: "Main Quest", exact: true }).click()
	await expect(button(page)).toHaveCount(0)
})

test("offers nothing for a selection that leaves the guide", async ({ page }) => {
	await page.keyboard.press("ControlOrMeta+a")
	expect(await page.evaluate(() => getSelection()?.toString().length ?? 0)).toBeGreaterThan(1000)
	// A selection rests for 200 ms before it gets a button.
	await page.waitForTimeout(500)
	await expect(button(page)).toHaveCount(0)
})

test("sends feedback on an image from the keyboard, beside the button that opens it", async ({
	page,
}) => {
	const image = page.getByRole("button", { name: "Crane Button" }).first()
	await image.focus()
	await page.keyboard.press("Tab")
	await expect(imageButton(page)).toBeFocused()
	await expect(imageButton(page)).toHaveCSS("opacity", "1")
	await page.keyboard.press("Enter")
	await expect(about(page, "image")).toContainText("Crane Button")

	expect(await submit(page)).toMatchObject({
		about: { caption: "Crane Button", headingId: "chain-links" },
	})
	await expect(imageButton(page)).toBeFocused()

	await image.click()
	await expect(page.getByRole("dialog", { name: "Crane Button" })).toBeVisible()
})

test("sends feedback on the slide a carousel shows", async ({ page }) => {
	const carousel = page.locator('[data-slot="carousel"]').first()
	const slide = carousel.getByRole("button", { name: "Give feedback on this image" })
	await carousel.getByRole("button", { name: "Next slide" }).click()
	await expect(slide).toHaveCount(1)
	await carousel.getByRole("button", { name: "Dry Dock - behind the boat" }).hover()
	await slide.click()
	await expect(page.getByRole("dialog", { name: "Image carousel" })).toBeHidden()

	expect(await submit(page)).toMatchObject({
		about: { caption: expect.stringContaining("Dry Dock - behind the boat") },
	})
})

test.describe("on a touch screen", () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

	test("sends feedback on the selected text", async ({ page }) => {
		await passage(page).evaluate(element => getSelection()?.selectAllChildren(element))

		const selected = await passage(page).evaluate(
			() => getSelection()?.getRangeAt(0).getBoundingClientRect().bottom,
		)

		const shown = await button(page).boundingBox()
		expect((shown?.y ?? Infinity) - (selected ?? 0)).toBeLessThan(20)

		await button(page).tap()
		await expect(about(page, "passage")).toContainText(text)
		expect(await submit(page)).toMatchObject({ about: { text: expect.stringContaining(text) } })
	})

	test("sends feedback on an image", async ({ page }) => {
		// Beside the caption, as the picture is a screenshot whose corners matter.
		const picture = page.getByRole("button", { name: "Crane Button" }).locator("img").first()
		await picture.scrollIntoViewIfNeeded()
		const above = await picture.boundingBox()
		const below = await imageButton(page).boundingBox()
		expect(below?.y).toBeGreaterThanOrEqual((above?.y ?? Infinity) + (above?.height ?? 0) - 1)

		await imageButton(page).tap()
		expect(await submit(page)).toMatchObject({ about: { caption: "Crane Button" } })
	})
})
