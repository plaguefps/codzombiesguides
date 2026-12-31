import { String as Str } from "effect"
import { expect, test } from "./test"

const ADS = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"

test("loads ads once, and only after the app has taken over the page", async ({ page }) => {
	const requests: Array<string> = []

	page.on("request", request => {
		if (Str.startsWith(ADS)(request.url())) requests.push(request.url())
	})
	await page.addInitScript(ads => {
		new MutationObserver((_records, observer) => {
			if (document.querySelector(`script[src^="${ads}"]`) === null) return
			performance.mark("ads-added")
			observer.disconnect()
		}).observe(document, { childList: true, subtree: true })
	}, ADS)

	const html = await (await page.request.get("/bestiary/host")).text()
	expect(html).not.toContain(ADS)

	await page.goto("/bestiary/host")
	await expect.poll(() => requests.length).toBe(1)

	const { hydrated, added } = await page.evaluate(() => ({
		hydrated: performance.getEntriesByName("hydrated")[0]?.startTime ?? Infinity,
		added: performance.getEntriesByName("ads-added")[0]?.startTime ?? -Infinity,
	}))

	expect(added).toBeGreaterThanOrEqual(hydrated)

	// Another page opens in the same document, which has its ads already.
	await page.getByRole("link", { name: "Go to Relics page" }).click()
	await expect(page).toHaveURL(/\/relics$/)
	expect(requests).toHaveLength(1)
})
