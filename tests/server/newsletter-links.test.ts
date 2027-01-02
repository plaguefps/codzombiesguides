import { Effect, Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { afterAll, beforeEach, describe, expect, test, vi } from "vite-plus/test"
import { NewsletterLinkRoutes } from "@/server/newsletter-links"
import { NewsletterTokens, newsletterTokensLayer } from "@/server/services/newsletter-tokens"

const { handler, dispose } = HttpRouter.toWebHandler(
	NewsletterLinkRoutes.pipe(Layer.provide(HttpServer.layerServices)),
	{ disableLogger: true },
)

/** What Resend was asked to do. */
const requests: Array<string> = []

beforeEach(() => {
	requests.length = 0
	vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
		const { method, url } = new Request(input, init)
		requests.push(`${method} ${new URL(url).pathname}`)

		return Response.json({ id: "contact" })
	})
})

afterAll(dispose)

const tokenFor = (action: "subscribe" | "unsubscribe") =>
	NewsletterTokens.pipe(
		Effect.flatMap(tokens =>
			action === "subscribe"
				? tokens.issueSubscribe("reader@example.com")
				: tokens.issueUnsubscribe("reader@example.com"),
		),
		Effect.provide(newsletterTokensLayer),
		Effect.runPromise,
	)

/** Opens a link as a mail app does, from another site. */
const open = async (path: string) => {
	const response = await handler(
		new Request(`https://example.com/api/newsletter/${path}`, {
			headers: { "sec-fetch-site": "cross-site" },
		}),
	)

	const page = new URL(response.headers.get("location") ?? "", "https://example.com")

	return {
		status: response.status,
		path: page.pathname,
		message: page.searchParams.get("message"),
	}
}

describe.each([
	{ action: "subscribe", other: "unsubscribe", request: "POST /contacts" },
	{
		action: "unsubscribe",
		other: "subscribe",
		request: "DELETE /contacts/reader@example.com",
	},
] as const)("$action link", ({ action, other, request }) => {
	const refused = (message: string) => ({
		status: 302,
		path: `/newsletter/${action}/error`,
		message,
	})

	test("does what it says and leads to the page that confirms it", async () => {
		const token = await tokenFor(action)
		expect(await open(`${action}?token=${token}&utm_source=mail`)).toEqual({
			status: 302,
			path: `/newsletter/${action}/success`,
			message: null,
		})
		expect(requests).toEqual([request])
	})

	test.each(["", "?token=", "?other=1"])("says that %j has no token", async search => {
		expect(await open(`${action}${search}`)).toEqual(refused("Missing Token"))
		expect(requests).toEqual([])
	})

	test("refuses a bad token, and one for the other link", async () => {
		const invalid = refused(`The ${action} token used is invalid. Please request a new one.`)
		expect(await open(`${action}?token=nope`)).toEqual(invalid)
		expect(await open(`${action}?token=${await tokenFor(other)}`)).toEqual(invalid)
		expect(requests).toEqual([])
	})
})
