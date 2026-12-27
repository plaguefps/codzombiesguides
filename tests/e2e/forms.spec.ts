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
