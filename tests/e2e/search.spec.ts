import { expectHydrated } from "./helpers/ui"
import { expect, test } from "./test"

for (const query of ["", "Totenreich"])
	test(`closes with Escape after typing "${query}"`, async ({ page }) => {
		await page.goto("/")
		await expectHydrated(page)
		await page.keyboard.press("ControlOrMeta+k")
		const box = page.getByRole("combobox", { name: "Search" })
		await box.fill(query)
		await page.keyboard.press("Escape")

		await expect(page.getByRole("dialog")).toHaveCount(0)
		await page.keyboard.press("ControlOrMeta+k")
		await expect(box).toHaveValue("")
	})

test("opens a map's marker whose whole name was typed", async ({ page }) => {
	await page.goto("/maps/terminus")
	await expectHydrated(page)
	const name = "Juggernog in Living Quarters"
	await page.getByRole("button", { name: "Search the map" }).click()
	await page.getByRole("combobox", { name: "Search areas and markers" }).fill(name)
	await page.getByRole("option", { name, exact: true }).click()

	const popup = page.locator("#map-marker-popup")
	await expect(popup).toBeVisible()
	await expect(popup.getByText("Living Quarters", { exact: true })).toBeVisible()
	await expect(popup.getByText("0.499, 0.571")).toBeVisible()
})

test.describe("on a phone", () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

	test("holds the keyboard open from the tap until the search has loaded", async ({ page }) => {
		const code = Promise.withResolvers<void>()

		await page.route(/search-popup/, async route => {
			await code.promise
			await route.continue()
		})

		await page.goto("/")
		await expectHydrated(page)
		await page.getByRole("button", { name: /^Search/ }).tap()

		// A phone's keyboard shows for as long as some field has the focus.
		const focused = page.locator("input:focus")
		await expect(focused).toHaveAttribute("aria-hidden", "true")
		const stand = await focused.elementHandle()

		code.resolve()
		await expect(page.getByRole("combobox", { name: "Search" })).toBeFocused()
		expect(await stand?.evaluate(input => input.isConnected)).toBe(false)

		// Once loaded too, a field has the focus before the tap is over.
		await page.keyboard.press("Escape")
		await expect(page.getByRole("dialog")).toHaveCount(0)

		await page.evaluate(() =>
			window.addEventListener("click", () => {
				document.body.dataset.focused = document.activeElement?.tagName ?? ""
			}),
		)

		await page.getByRole("button", { name: /^Search/ }).tap()
		await expect(page.locator("body")).toHaveAttribute("data-focused", "INPUT")
		await expect(page.getByRole("combobox", { name: "Search" })).toBeFocused()
	})

	test("opens the tapped one of two results with the same title", async ({ page }) => {
		await page.goto("/")
		await expectHydrated(page)
		await page.getByRole("button", { name: /^Search/ }).tap()
		await page.getByRole("combobox", { name: "Search" }).fill("Vending Machine")
		const options = page.getByRole("option", { name: "Vending Machine", exact: true })
		await expect(options.nth(1)).toBeVisible()
		await options.nth(1).tap()
		await expect(page).toHaveURL(/vending-machine/)
		const second = page.url()

		await page.goto("/")
		await expectHydrated(page)
		await page.getByRole("button", { name: /^Search/ }).tap()
		await page.getByRole("combobox", { name: "Search" }).fill("Vending Machine")
		await options.first().tap()
		await expect(page).toHaveURL(/vending-machine/)
		expect(page.url()).not.toBe(second)
	})
})
