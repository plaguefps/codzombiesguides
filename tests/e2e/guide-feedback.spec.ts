import type { TFeedbackPayload } from "@/forms/schemas"
import { Option } from "effect"
import { interceptFeedback } from "./helpers/forms"
import { expectHydrated } from "./helpers/ui"
import { expect, type Locator, type Page, test } from "./test"

const text = "This main quest has our crew follow the Twins"

const passage = (page: Page) => page.locator("#body p", { hasText: text }).first()

const button = (page: Page) => page.locator("#passage-feedback")

const dialog = (page: Page) => page.getByRole("dialog", { name: "Feedback Submission" })

const about = (page: Page, kind: "passage" | "image") =>
	dialog(page).getByRole("group", { name: `About this ${kind}` })

/** What the test's page has sent. */
let sent: ReadonlyArray<TFeedbackPayload> = []

/** Writes a message and sends it, and returns what the server would get. */
const submit = async (page: Page) => {
	await expect(dialog(page).getByLabel("Message")).toBeFocused()
	await page.keyboard.type("A typo")
	await dialog(page).getByRole("button", { name: "Submit Feedback" }).click()
	await expect(dialog(page)).toBeHidden()
	expect(sent).toHaveLength(1)

	return sent[0]
}

test.beforeEach(async ({ page }) => {
	sent = await interceptFeedback(page)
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
		page: Option.some("/main-quests/black-ops-7/totenreich"),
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

test("keeps the selection while the button is pressed", async ({ page }) => {
	await passage(page).click({ clickCount: 3 })
	await button(page).hover()
	await page.mouse.down()
	await expect(button(page)).not.toBeFocused()
	expect(await page.evaluate(() => getSelection()?.toString())).toContain(text)
	await page.mouse.up()
	await expect(about(page, "passage")).toContainText(text)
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

const inViewer = (viewer: Locator) =>
	viewer.getByRole("button", { name: "Give feedback on this image" })

test("adds an opened image to the form, over its viewer", async ({ page }) => {
	// The form was in the page before the viewer, and still goes on top of it.
	await passage(page).click({ clickCount: 3 })
	await button(page).click()
	await expect(dialog(page).getByLabel("Message")).toBeFocused()
	await page.keyboard.press("Escape")
	await expect(dialog(page)).toBeHidden()

	await page.getByRole("button", { name: "Crane Button" }).first().click()
	const viewer = page.getByRole("dialog", { name: "Crane Button" })
	const close = viewer.getByRole("button", { name: "Close" })
	await expect(inViewer(viewer)).toBeVisible()
	const left = await inViewer(viewer).boundingBox()
	const right = await close.boundingBox()
	expect((left?.x ?? Infinity) + (left?.width ?? 0)).toBeLessThan(right?.x ?? 0)

	await inViewer(viewer).click()
	await expect(about(page, "image")).toContainText("Crane Button")
	expect(await submit(page)).toMatchObject({
		about: { caption: "Crane Button", headingId: "chain-links" },
	})
	await expect(inViewer(viewer)).toBeFocused()
	await close.click()
	await expect(viewer).toHaveCount(0)
})

test("closes only the form with Escape, and then the viewer", async ({ page }) => {
	await page.getByRole("button", { name: "Crane Button" }).first().click()
	const viewer = page.getByRole("dialog", { name: "Crane Button" })
	await inViewer(viewer).click()
	await expect(dialog(page).getByLabel("Message")).toBeFocused()
	await page.keyboard.press("Escape")
	await expect(dialog(page)).toBeHidden()
	await expect(viewer).toBeVisible()
	await page.keyboard.press("Escape")
	await expect(viewer).toBeHidden()
})

test("adds the slide a carousel's viewer shows", async ({ page }) => {
	const carousel = page.locator('[data-slot="carousel"]').first()
	await carousel.getByRole("button", { name: "Next slide" }).click()
	await carousel.getByRole("button", { name: "Dry Dock - behind the boat" }).click()
	const viewer = page.getByRole("dialog", { name: "Image carousel" })
	await inViewer(viewer).click()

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
})

test.describe("on a phone", () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
	test.skip(({ browserName }) => browserName !== "chromium", "The others report a mouse")

	const add = (page: Page) => page.getByRole("button", { name: "Add to Feedback Form" })

	/** The middle of a picture, or a point as far off it as `dy`. */
	const tap = async (page: Page, name: string, { dx = 0, dy = 0 } = {}) => {
		const picture = page.getByRole("img", { name }).first()
		await picture.scrollIntoViewIfNeeded()
		const box = await picture.boundingBox()

		if (box === null) throw new Error("The picture isn't on the page")
		await page.touchscreen.tap(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy)

		return box
	}

	test("asks over a tapped image, and adds it to the form", async ({ page }) => {
		const box = await tap(page, "Crane Button")
		const shown = await add(page).boundingBox()
		expect((shown?.x ?? 0) + (shown?.width ?? 0) / 2).toBeCloseTo(box.x + box.width / 2, 0)
		expect((shown?.y ?? 0) + (shown?.height ?? 0) / 2).toBeCloseTo(box.y + box.height / 2, 0)

		await add(page).tap()
		await expect(about(page, "image")).toContainText("Crane Button")
		await expect(page.getByRole("dialog")).toHaveCount(1)
		expect(await submit(page)).toMatchObject({
			about: { caption: "Crane Button", headingId: "chain-links" },
		})
		await expect(add(page)).toHaveCount(0)
	})

	test("stops asking on a tap anywhere else, on the image or off it", async ({ page }) => {
		for (const dy of [70, 130]) {
			await tap(page, "Crane Button")
			await expect(add(page)).toBeVisible()
			await tap(page, "Crane Button", { dy })
			await expect(add(page)).toHaveCount(0)
		}
	})

	test("asks over one image at a time, slides included", async ({ page }) => {
		await tap(page, "Crane Button")
		await tap(page, "Chain Links")
		await expect(add(page)).toHaveCount(1)

		const carousel = page.locator('[data-slot="carousel"]').first()
		await tap(page, "Core Foundry - in the corner next to the VS-Recon wall buy", { dy: 40 })
		await expect(add(page)).toHaveCount(1)
		await expect(carousel.getByRole("button", { name: "Add to Feedback Form" })).toBeVisible()
		await carousel.getByRole("button", { name: "Next slide" }).tap()
		await expect(add(page)).toHaveCount(0)
	})
})

test.describe("in a narrow window", () => {
	test.use({ viewport: { width: 700, height: 900 } })

	test("asks over a clicked image, which opens no viewer there", async ({ page }) => {
		const add = page.getByRole("button", { name: "Add to Feedback Form" })
		const picture = page.getByRole("img", { name: "Crane Button" }).first()
		await picture.scrollIntoViewIfNeeded()
		const box = await picture.boundingBox()

		if (box === null) throw new Error("The picture isn't on the page")
		const { x, y, width, height } = box

		await page.mouse.click(x + width / 2, y + height / 2)
		await expect(add).toBeVisible()
		await page.mouse.click(x + width / 2, y + height + 20)
		await expect(add).toHaveCount(0)

		await page.mouse.click(x + width / 2, y + height / 2)
		await add.click()
		await expect(about(page, "image")).toContainText("Crane Button")
		await expect(page.getByRole("dialog")).toHaveCount(1)
	})

	for (const path of [
		"/main-quests/black-ops-4/blood-of-the-dead",
		"/main-quests/black-ops-2/origins",
		"/main-quests/black-ops-cold-war/outbreak",
	]) {
		test(`covers each picture of ${path} exactly, whatever its shape`, async ({ page }) => {
			await page.goto(path, { waitUntil: "domcontentloaded" })
			await expectHydrated(page)

			const layers = page
				.locator("#body")
				.getByRole("button", { name: "Give feedback on this image" })

			await expect(layers.first()).toBeAttached()

			const misplaced = await layers.evaluateAll(buttons => {
				const names: Array<string> = []

				for (const layer of buttons) {
					const picture = layer.parentElement?.parentElement?.querySelector("img")
					const over = layer.getBoundingClientRect()
					const under = picture?.getBoundingClientRect() ?? new DOMRect()

					const isOver =
						Math.abs(over.left - under.left) < 1.5 &&
						Math.abs(over.top - under.top) < 1.5 &&
						Math.abs(over.right - under.right) < 1.5 &&
						Math.abs(over.bottom - under.bottom) < 1.5

					if (!isOver) names.push(picture?.alt ?? "No picture")
				}

				return names
			})

			expect(await layers.count()).toBeGreaterThan(5)
			expect(misplaced).toEqual([])
		})
	}
})
