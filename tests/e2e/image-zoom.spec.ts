import { expectHydrated } from "./helpers/ui"
import { expect, type Locator, type Page, test } from "./test"

const caption = "Core Foundry - in the corner next to the VS-Recon wall buy"

test.beforeEach(async ({ page }) => {
	await page.goto("/main-quests/black-ops-7/totenreich", { waitUntil: "domcontentloaded" })
	await expect(
		page.locator('[data-slot="carousel"]').first().getByRole("button", { name: "Next slide" }),
	).toBeEnabled({ timeout: 15_000 })
	await expectHydrated(page)
})

/** Waits for the dialog to reach its full size, which the zoom is measured against. */
const openedImage = async (dialog: Locator, image: Locator) => {
	await expect(image).toHaveCSS("opacity", "1")
	await dialog.evaluate(async node => {
		for (const animation of node.getAnimations()) await animation.finished
	})

	return { dialog, image }
}

const openImage = async (page: Page) => {
	await page.getByRole("button", { name: "Crane Button" }).click()
	const dialog = page.getByRole("dialog", { name: "Crane Button" })

	return openedImage(dialog, dialog.locator("img"))
}

const openCarousel = async (page: Page) => {
	const carousel = page.locator('[data-slot="carousel"]').first()
	await carousel.getByRole("button", { name: caption }).click()
	const dialog = page.getByRole("dialog", { name: "Image carousel" })

	return openedImage(dialog, dialog.getByRole("img", { name: caption, exact: true }))
}

const boxOf = async (item: Locator) => {
	const box = await item.boundingBox()

	if (box === null) throw new Error("The image isn't on the page")

	return box
}

const shownImage = async (page: Page, name: string) => {
	const image = page.getByRole("img", { name, exact: true }).first()
	await image.scrollIntoViewIfNeeded()

	return image
}

const fileOf = (image: Locator) => image.evaluate((node: HTMLImageElement) => node.currentSrc)

/** Turns the wheel over a point of the image, as shares of its size, and waits for the zoom to end. */
const zoomIn = async (page: Page, image: Locator, x = 0.5, y = 0.5) => {
	const fitted = await boxOf(image)
	await page.mouse.move(fitted.x + fitted.width * x, fitted.y + fitted.height * y)
	await page.mouse.wheel(0, -500)
	await expect.poll(async () => (await boxOf(image)).width / fitted.width).toBeCloseTo(2, 3)

	return fitted
}

const drag = async (page: Page, dx: number, dy: number, from: { x: number; y: number }) => {
	await page.mouse.move(from.x, from.y)
	await page.mouse.down()
	await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 })
	await page.mouse.up()
}

const middleOf = ({ x, y, width, height }: Awaited<ReturnType<typeof boxOf>>) => ({
	x: x + width / 2,
	y: y + height / 2,
})

test("zooms a guide's image around the pointer, drags it and fits it again on a click", async ({
	page,
}) => {
	const { dialog, image } = await openImage(page)
	const fitted = await zoomIn(page, image, 0.25, 0.25)
	const zoomed = await boxOf(image)

	// A quarter of the image is still under the pointer.
	expect(zoomed.x + zoomed.width / 4).toBeCloseTo(fitted.x + fitted.width / 4, -1)
	expect(zoomed.y + zoomed.height / 4).toBeCloseTo(fitted.y + fitted.height / 4, -1)

	await drag(page, -100, -60, middleOf(fitted))
	const dragged = await boxOf(image)
	expect(dragged.x - zoomed.x).toBeCloseTo(-100, -1)
	expect(dragged.y - zoomed.y).toBeCloseTo(-60, -1)

	// Let go over the backdrop, past the image's edge.
	const right = { x: fitted.x + fitted.width - 40, y: middleOf(fitted).y }
	await drag(page, 5 - right.x, 0, right)
	const edge = await boxOf(image)
	expect(edge.x + edge.width).toBeCloseTo(fitted.x + fitted.width, -1)
	await expect(dialog).toBeVisible()

	await page.mouse.click(middleOf(fitted).x, middleOf(fitted).y)
	await expect.poll(async () => (await boxOf(image)).width).toBeCloseTo(fitted.width, 0)
	await dialog.getByRole("button", { name: "Close" }).click()
	await expect(dialog).toHaveCount(0)

	const reopened = await openImage(page)
	await expect.poll(async () => (await boxOf(reopened.image)).width).toBeCloseTo(fitted.width, 0)
})

test.describe("on a screen of ordinary density", () => {
	test.use({ deviceScaleFactor: 1 })

	test("requests the full file only once the image is opened, and zooms on a click", async ({
		page,
	}) => {
		const requested = page.waitForRequest(/totenreich-crane-button\.webp$/)
		const inGuide = page.getByRole("button", { name: "Crane Button" }).locator("img")
		await inGuide.scrollIntoViewIfNeeded()
		await expect.poll(() => fileOf(inGuide)).toMatch(/crane-button-1200\.webp$/)

		const { image } = await openImage(page)
		await requested
		const fitted = await boxOf(image)
		await page.mouse.click(fitted.x + fitted.width / 4, fitted.y + fitted.height / 4)
		await expect.poll(async () => (await boxOf(image)).width / fitted.width).toBeCloseTo(2.5, 3)
		const zoomed = await boxOf(image)
		expect(zoomed.x + zoomed.width / 4).toBeCloseTo(fitted.x + fitted.width / 4, -1)
		expect(zoomed.y + zoomed.height / 4).toBeCloseTo(fitted.y + fitted.height / 4, -1)
	})
})

test("zooms with the keys, and closes with Escape", async ({ page }) => {
	const { dialog, image } = await openImage(page)
	const { width } = await boxOf(image)
	const scale = async () => (await boxOf(image)).width / width

	await page.keyboard.press("+")
	await expect.poll(scale).toBeCloseTo(1.5, 3)
	await page.keyboard.press("-")
	await expect.poll(scale).toBeCloseTo(1, 3)
	await page.keyboard.press("+")
	await expect.poll(scale).toBeCloseTo(1.5, 3)
	await page.keyboard.press("0")
	await expect.poll(scale).toBeCloseTo(1, 3)

	await page.keyboard.press("Enter")
	await expect.poll(scale).toBeCloseTo(2.5, 3)
	await page.keyboard.press("Escape")
	await expect(dialog).toHaveCount(0)
})

test("drags a zoomed slide without changing it, and fits it again on the next", async ({
	page,
}) => {
	const { dialog, image } = await openCarousel(page)
	const slide = (number: number) => dialog.getByRole("button", { name: `Slide ${number} of 4` })
	const fitted = await zoomIn(page, image)
	const zoomed = await boxOf(image)
	const { x, y } = middleOf(fitted)

	await drag(page, -300, 0, { x: x + 100, y })
	expect((await boxOf(image)).x - zoomed.x).toBeCloseTo(-300, -1)
	await expect(slide(1)).toHaveAttribute("aria-current", "true")
	await expect(dialog).toBeVisible()

	await page.keyboard.press("ArrowRight")
	await expect(slide(2)).toHaveAttribute("aria-current", "true")
	await page.keyboard.press("ArrowLeft")
	await expect(slide(1)).toHaveAttribute("aria-current", "true")
	await expect.poll(async () => (await boxOf(image)).width).toBeCloseTo(fitted.width, 0)
	await expect.poll(async () => (await boxOf(image)).x).toBeCloseTo(fitted.x, 0)

	// Past the middle of the slide, as the test's drag is too sudden to count as a flick.
	await drag(page, -600, 0, { x: x + 300, y })
	await expect(slide(2)).toHaveAttribute("aria-current", "true")
	await expect(dialog).toBeVisible()
})

test.describe("in a narrow window", () => {
	test.use({ viewport: { width: 1000, height: 800 }, deviceScaleFactor: 1 })

	test("shows the full file, which stays sharp when zoomed", async ({ page }) => {
		const { image } = await openImage(page)
		await expect.poll(() => fileOf(image)).toMatch(/crane-button\.webp$/)
		await page.keyboard.press("Escape")

		const carousel = await openCarousel(page)
		await expect.poll(() => fileOf(carousel.image)).toMatch(/wooden-box\.webp$/)
	})
})

for (const [device, viewport] of [
	["a phone", { width: 390, height: 844 }],
	["a tablet", { width: 1180, height: 820 }],
] as const) {
	test.describe(`on ${device}`, () => {
		test.use({ viewport, isMobile: true, hasTouch: true })

		test("doesn't open an image, which a pinch of the page zooms", async ({
			page,
			browserName,
		}) => {
			test.skip(browserName !== "chromium", "The others report a mouse even as a phone")

			for (const name of ["Crane Button", caption]) {
				const { x, y } = middleOf(await boxOf(await shownImage(page, name)))
				await page.touchscreen.tap(x, y)
			}

			// Longer than a viewer takes to open.
			await page.waitForTimeout(500)
			await expect(page.getByRole("dialog")).toHaveCount(0)
		})
	})
}

test.describe("on a large screen", () => {
	test.use({ viewport: { width: 2400, height: 1400 }, deviceScaleFactor: 1 })

	test("opens images no wider than 1280 pixels", async ({ page }) => {
		const { image } = await openImage(page)
		expect((await boxOf(image)).width).toBeCloseTo(1280, 0)
		await page.keyboard.press("Escape")

		const carousel = await openCarousel(page)
		expect((await boxOf(carousel.image)).width).toBeCloseTo(1280, 0)
	})
})

for (const [picture, path, name, ratio] of [
	[
		"an upright",
		"/main-quests/black-ops-4/blood-of-the-dead",
		/Challenge Symbol Cipher/,
		900 / 1200,
	],
	["a wide", "/main-quests/black-ops-2/origins", /Fire Puzzle Cipher Key/, 1795 / 561],
] as const) {
	test(`opens ${picture} image at its own shape, inside the window`, async ({ page }) => {
		await page.goto(path, { waitUntil: "domcontentloaded" })
		await expectHydrated(page)
		await page.getByRole("button", { name }).first().click()
		const dialog = page.getByRole("dialog", { name })
		const { image } = await openedImage(dialog, dialog.locator("img"))
		const { x, y, width, height } = await boxOf(image)
		const window = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))

		expect(width / height).toBeCloseTo(ratio, 1)
		expect(x).toBeGreaterThanOrEqual(0)
		expect(x + width).toBeLessThanOrEqual(window.width)
		expect(y + height).toBeLessThanOrEqual(window.height)

		const close = await boxOf(dialog.getByRole("button", { name: "Close" }))
		expect(close.y).toBeGreaterThanOrEqual(0)
		// At the picture's corner, not the corner of a wider box around it.
		expect(close.x + close.width).toBeCloseTo(x + width, 0)
	})
}
