import { expect, test } from "./test"

test("spaces out the items of a guide's list", async ({ page }) => {
	await page.goto("/privacy-policy")

	// `typeset.css` spaces them, and skips a list that carries a `data-slot`.
	const item = page.locator("article ul li + li").first()

	await expect(item).not.toHaveCSS("margin-top", "0px")
})
