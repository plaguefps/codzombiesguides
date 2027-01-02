import { Array as Arr, Effect, Layer, Option, Predicate, Schema, String as Str } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpRouter, HttpServer } from "effect/http"
import { RpcClient, RpcSerialization } from "effect/rpc"
import { afterAll, beforeEach, describe, expect, test } from "vite-plus/test"
import { FORMS_PATH, FormsRpcs, formsSerializationLayer, MAX_FORM_BYTES } from "@/forms/rpc"
import { FeedbackPayload, type TFeedbackPayload } from "@/forms/schemas"
import { FormRoutes } from "@/server/forms"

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

const feedback = {
	title: "Feedback Form Submission",
	feedback: "The marker is wrong.",
	page: Option.none<string>(),
}

/** Sends feedback as a page does. */
const send = async (payload: TFeedbackPayload, headers: Record<string, string> = {}) => {
	let status = 0

	const fetch: typeof globalThis.fetch = Object.assign(
		async (input: RequestInfo | URL, init?: RequestInit) => {
			const response = await handler(new Request(input, init))
			status = response.status

			return response
		},
		{ preconnect: () => {} },
	)

	const success = await RpcClient.make(FormsRpcs).pipe(
		Effect.flatMap(forms => forms.Feedback(payload)),
		Effect.map(result => result.success),
		Effect.catchTag("RpcClientError", () => Effect.succeed(false)),
		Effect.scoped,
		Effect.provide(
			RpcClient.layerProtocolHttp({
				url: `https://example.com${FORMS_PATH}`,
				transformClient: HttpClient.mapRequest(
					HttpClientRequest.setHeaders({ "sec-fetch-site": "same-origin", ...headers }),
				),
			}).pipe(
				Layer.provide([FetchHttpClient.layer, formsSerializationLayer]),
				Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
			),
		),
		Effect.runPromise,
	)

	return { status, success }
}

const accepted = { status: 200, success: true }

describe("feedback", () => {
	test("files the page it was sent from under this site's own address", async () => {
		const page = "/maps/terminus?exclude=perk&exclude=door#attic"

		expect(
			await send({ ...feedback, page: Option.some(page) }, { "x-forwarded-host": "evil.example" }),
		).toEqual(accepted)
		expect(descriptions).toEqual([
			`The marker is wrong.\n\n---\nPage: <https://example.com${page}>`,
		])
	})

	test("takes feedback that comes without a page", async () => {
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
		["a backslash at the end, which would keep the link open", "/maps?x=\\"],
		["a script", "javascript:alert(1)"],
		["nothing", ""],
		["more than 4,096 characters", `/${Str.repeat(4096)("a")}`],
	])("files feedback without its page when that is %s", async (_, page) => {
		expect(await send({ ...feedback, page: Option.some(page) })).toEqual(accepted)
		expect(descriptions).toEqual(["The marker is wrong."])
	})

	test("takes an email or none", async () => {
		expect(await send({ ...feedback, email: "reader@example.com" })).toEqual(accepted)
		expect(await send({ ...feedback, email: "" })).toEqual(accepted)
		expect(descriptions).toEqual([
			"The marker is wrong.\n\n---\nContact: reader@example.com",
			"The marker is wrong.",
		])
	})

	test("takes one form per request", async () => {
		const serialization = await RpcSerialization.RpcSerialization.pipe(
			Effect.provide(formsSerializationLayer),
			Effect.runPromise,
		)

		const payload = await Schema.encodePromise(serialization.codecFor(FeedbackPayload))(feedback)

		const post = (...ids: ReadonlyArray<string>) => {
			const body = serialization.makeUnsafe().encode(
				// oxlint-disable-next-line anti-slop-effect/no-manual-tagged-construction -- Effect has no constructor for a message as it travels.
				Arr.map(ids, id => ({ _tag: "Request", id, tag: "Feedback", payload, headers: [] })),
			)

			return handler(
				new Request(`https://example.com${FORMS_PATH}`, {
					method: "POST",
					headers: { "sec-fetch-site": "same-origin" },
					body: Predicate.isUint8Array(body) ? new Uint8Array(body) : null,
				}),
			)
		}

		await post("1")
		expect(descriptions).toHaveLength(1)
		await post("1", "2")
		expect(descriptions).toHaveLength(1)
	})

	test("stops reading a body once it is too large", async () => {
		let sent = 0

		const body = new ReadableStream<Uint8Array>({
			pull: controller => {
				controller.enqueue(new Uint8Array(MAX_FORM_BYTES / 4))
				sent += 1

				if (sent > 50) controller.close()
			},
		})

		// Node asks for `duplex`, which the DOM's types don't know.
		const init = { method: "POST", body, duplex: "half" }

		const response = await handler(
			new Request(new Request(`https://example.com${FORMS_PATH}`, init), {
				headers: { "sec-fetch-site": "same-origin" },
			}),
		)

		expect(response.status).toBe(413)
		expect(sent).toBeLessThan(10)
	})

	test("refuses other sites", async () => {
		expect(await send(feedback, { "sec-fetch-site": "cross-site" })).toEqual({
			status: 403,
			success: false,
		})
		expect(descriptions).toEqual([])
	})
})
