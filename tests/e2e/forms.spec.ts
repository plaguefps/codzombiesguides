import type { Page } from "@playwright/test"
import { readFile } from "node:fs/promises"
import { String as Str } from "effect"
import { expectHydrated, expectInteractiveMapReady } from "./helpers/ui"
import { expect, test } from "./test"

test.describe("forms", () => {
	test("surfaces newsletter validation for invalid input", async ({ page }) => {
		await page.goto("/newsletter/unsubscribe/")

		const form = page.locator("main form")
		await expectHydrated(page)
		await expect(page.getByRole("heading", { name: "Unsubscribe from Newsletter" })).toBeVisible()

		const emailInput = form.getByPlaceholder("you@example.com")
		await emailInput.fill("not-an-email")
		await form.getByRole("button", { name: "Send Unsubscribe Link" }).click()

		await expect(emailInput).toHaveAttribute("aria-invalid", "true")
		await expect
			.poll(() => emailInput.evaluate((input: HTMLInputElement) => input.validationMessage))
			.toContain("email")
	})

	test("submits the newsletter form with valid input", async ({ page }) => {
		await page.goto("/")

		const form = page.locator("footer form")
		await expectHydrated(page)
		await form.getByPlaceholder("you@example.com").fill("reader@example.com")
		await form.getByRole("button", { name: "Subscribe" }).click()

		await expect(page.getByText("We've received your request", { exact: true })).toBeVisible()
		await expect(
			page.getByText(
				"If this email isn't already subscribed a verification link will be sent to your inbox.",
				{ exact: true },
			),
		).toBeVisible()
		await expect(form.getByPlaceholder("you@example.com")).toHaveValue("")
	})
	test("acknowledges an unsubscribe request neutrally", async ({ page }) => {
		await page.goto("/newsletter/unsubscribe/")
		const form = page.locator("main form")
		await expectHydrated(page)
		await form.getByPlaceholder("you@example.com").fill("reader@example.com")
		await form.getByRole("button", { name: "Send Unsubscribe Link" }).click()
		await expect(page.getByText("We've received your request", { exact: true })).toBeVisible()
		await expect(
			page.getByText(
				"If this email is already subscribed a verification link will be sent to your inbox.",
				{ exact: true },
			),
		).toBeVisible()
	})

	test("sends feedback with the address the page has by then", async ({ page }) => {
		await page.route("**/api/forms/feedback", route =>
			route.fulfill({ json: { success: true, message: "Thanks!" } }),
		)
		await page.goto("/maps/terminus")
		await expectInteractiveMapReady(page)
		await page.getByRole("button", { name: "Hide All Markers" }).click()
		await expect(page).toHaveURL(/exclude=/)

		await page.keyboard.press("f")
		const dialog = page.getByRole("dialog", { name: "Feedback Submission" })
		await dialog.getByLabel("Message").fill("The marker is wrong.")
		const sent = page.waitForRequest("**/api/forms/feedback")
		await dialog.getByRole("button", { name: "Submit Feedback" }).click()

		const { pathname, search } = new URL(page.url())
		expect((await sent).postDataJSON()).toMatchObject({ page: `${pathname}${search}` })
		await expect(page.getByText("Feedback submitted successfully!")).toBeVisible()
		await expect(dialog).toBeHidden()
	})

	test.describe("feedback with screenshots", () => {
		const screenshot = "public/logo.png"

		const dialog = (page: Page) => page.getByRole("dialog", { name: "Feedback Submission" })

		const previews = (page: Page) => dialog(page).getByRole("img")

		/** Pastes into the message, and says whether the form took it over from the field. */
		const paste = async (page: Page, { text = "", image = false }) => {
			const png = image ? [...(await readFile(screenshot))] : null

			return dialog(page)
				.getByLabel("Message")
				.evaluate(
					(field, { text, png }) => {
						const clipboardData = new DataTransfer()

						if (text !== "") clipboardData.setData("text/plain", text)

						if (png !== null)
							clipboardData.items.add(
								new File([new Uint8Array(png)], "image.png", { type: "image/png" }),
							)

						const event = new ClipboardEvent("paste", {
							clipboardData,
							bubbles: true,
							cancelable: true,
						})

						// WebKit leaves the clipboard of a made up event empty.
						if (event.clipboardData?.types.length !== clipboardData.types.length)
							Object.defineProperty(event, "clipboardData", { value: clipboardData })

						return !field.dispatchEvent(event)
					},
					{ text, png },
				)
		}

		test.beforeEach(async ({ page }) => {
			await page.goto("/")
			await expectHydrated(page)
			await page.keyboard.press("f")
			await expect(dialog(page)).toBeVisible()
		})

		test("sends the chosen and pasted ones, and keeps them when that fails", async ({ page }) => {
			const answers = [
				{ success: false, message: "Linear is down." },
				{ success: true, message: "Thanks!" },
			]

			const bodies: Array<string> = []

			await page.route("**/api/forms/feedback/images", async route => {
				bodies.push(route.request().postDataBuffer()?.toString("latin1") ?? "")
				await route.fulfill({ json: answers[bodies.length - 1] })
			})

			await dialog(page).getByLabel("Message").fill("The marker is wrong.")
			await dialog(page).getByLabel("Add images").setInputFiles([screenshot, screenshot])
			await expect(previews(page)).toHaveCount(2)
			await dialog(page).getByRole("button", { name: "Remove image 1" }).click()
			await expect(previews(page)).toHaveCount(1)
			expect(await paste(page, { image: true })).toBe(true)
			await expect(previews(page)).toHaveCount(2)

			for (const preview of await previews(page).all())
				await expect
					.poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth))
					.toBeGreaterThan(0)

			await dialog(page).getByRole("button", { name: "Submit Feedback" }).click()
			await expect(page.getByText("Linear is down.").first()).toBeVisible()
			await expect(dialog(page).getByLabel("Message")).toHaveValue("The marker is wrong.")
			await expect(previews(page)).toHaveCount(2)

			await dialog(page).getByRole("button", { name: "Submit Feedback" }).click()
			await expect(page.getByText("Feedback submitted successfully!")).toBeVisible()
			await expect(dialog(page)).toBeHidden()

			expect(bodies).toHaveLength(2)

			for (const body of bodies) {
				expect(body).toContain('"feedback":"The marker is wrong."')
				expect(Str.split(body, 'name="image"; filename="image"')).toHaveLength(3)
			}

			await page.keyboard.press("f")
			await expect(dialog(page)).toBeVisible()
			await expect(previews(page)).toHaveCount(0)
		})

		test("says why a file can't be added", async ({ page }) => {
			const input = dialog(page).getByLabel("Add images")
			await input.setInputFiles({
				name: "marker.png",
				mimeType: "image/png",
				buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"),
			})
			await expect(dialog(page).getByRole("alert")).toHaveText(
				"Only PNG, JPEG, WebP and GIF images can be added.",
			)

			await input.setInputFiles([screenshot, screenshot, screenshot, screenshot])
			await expect(dialog(page).getByRole("alert")).toHaveText("You can add up to 3 images.")
			await expect(previews(page)).toHaveCount(3)
			await expect(input).toHaveCount(0)
		})

		test("leaves pasted text to the field", async ({ page }) => {
			expect(await paste(page, { text: "Cells" })).toBe(false)
			expect(await paste(page, { text: "Cells", image: true })).toBe(false)
			await expect(previews(page)).toHaveCount(0)
		})
	})

	test("gives focus back to the button that opened a form", async ({ page }) => {
		await page.goto("/")
		await expectHydrated(page)
		// An open dialog hides the page behind it from assistive technology, and so from role lookups.
		const button = page.getByRole("button", { name: "Contact Us", includeHidden: true })
		await button.click()
		await expect(page.getByRole("dialog", { name: /contact/i })).toBeVisible()
		await expect(button).toHaveAttribute("aria-expanded", "true")
		await page.keyboard.press("Escape")

		await expect(button).toBeFocused()
		await expect(button).toHaveAttribute("aria-expanded", "false")
	})
})
