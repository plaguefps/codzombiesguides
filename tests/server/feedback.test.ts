import { Layer, Schema, String as Str } from "effect"
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http"
import { afterAll, beforeEach, describe, expect, test } from "vite-plus/test"
import { FeedbackPayload, type TFeedbackPayload } from "@/forms/schemas"
import { FormRoutes } from "@/server/forms"

const encodePayload = Schema.encodePromise(Schema.fromJsonString(FeedbackPayload))

const decodeIssue = Schema.decodeUnknownPromise(
	Schema.fromJsonString(
		Schema.Struct({
			variables: Schema.Struct({ input: Schema.Struct({ description: Schema.String }) }),
		}),
	),
)

const descriptions: Array<string> = []

/** Stands in for Linear, so no test reaches the real one. */
const fakeLinear: typeof fetch = Object.assign(
	async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init)

		if (request.url !== "https://api.linear.app/graphql")
			throw new Error(`Unexpected request to ${request.url}`)

		const { variables } = await decodeIssue(await request.text())
		descriptions.push(variables.input.description)

		return Response.json({ data: { issueCreate: { success: true } } })
	},
	{ preconnect: () => {} },
)

const { handler, dispose } = HttpRouter.toWebHandler(
	FormRoutes.pipe(
		Layer.provide([Layer.succeed(FetchHttpClient.Fetch, fakeLinear), HttpServer.layerServices]),
	),
	{ disableLogger: true },
)

afterAll(dispose)

beforeEach(() => {
	descriptions.length = 0
})

const feedback = { title: "Feedback Form Submission", feedback: "The marker is wrong." }

const send = async (payload: TFeedbackPayload, headers: Record<string, string> = {}) => {
	const response = await handler(
		new Request("https://example.com/api/forms/feedback", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"sec-fetch-site": "same-origin",
				...headers,
			},
			body: await encodePayload(payload),
		}),
	)

	return { status: response.status, success: response.ok && (await response.json()).success }
}

const accepted = { status: 200, success: true }

describe("feedback", () => {
	test("files the page it was sent from under this site's own address", async () => {
		const page = "/maps/terminus?exclude=perk&exclude=door#attic"

		expect(await send({ ...feedback, page }, { "x-forwarded-host": "evil.example" })).toEqual(
			accepted,
		)
		expect(descriptions).toEqual([
			`The marker is wrong.\n\n---\nPage: <https://example.com${page}>`,
		])
	})

	test("takes feedback from a page loaded before the form sent an address", async () => {
		expect(await send(feedback)).toEqual(accepted)
		expect(descriptions).toEqual(["The marker is wrong."])
	})

	test.each([
		["another site", "https://evil.example/"],
		["another site without its protocol", "//evil.example/"],
		["another site behind a backslash", "/\\evil.example/"],
		["another site behind a tab, which URLs drop", "/\t/evil.example/"],
		["a way out of the link", "/maps> [here](https://evil.example)"],
		["a second line", "/maps\nPage: x"],
		["a script", "javascript:alert(1)"],
		["nothing", ""],
		["more than 4,096 characters", `/${Str.repeat(4096)("a")}`],
	])("files feedback without its page when that is %s", async (_, page) => {
		expect(await send({ ...feedback, page })).toEqual(accepted)
		expect(descriptions).toEqual(["The marker is wrong."])
	})

	test("refuses other sites", async () => {
		expect(await send(feedback, { "sec-fetch-site": "cross-site" })).toEqual({
			status: 403,
			success: false,
		})
		expect(descriptions).toEqual([])
	})
})
