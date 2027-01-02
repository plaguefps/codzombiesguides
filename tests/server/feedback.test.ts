import {
	Array as Arr,
	Effect,
	Layer,
	Option,
	Order,
	Predicate,
	Schema,
	String as Str,
} from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpRouter, HttpServer } from "effect/http"
import { Rpc, RpcClient, RpcGroup, RpcSerialization } from "effect/rpc"
import { UiSchema } from "effect/ui"
import { afterAll, beforeEach, describe, expect, test } from "vite-plus/test"
import { MAX_IMAGE_BYTES, MAX_IMAGES } from "@/forms/images"
import { FORMS_PATH, FormResult, formsSerializationLayer, MAX_FORM_BYTES } from "@/forms/rpc"
import { FeedbackPayload, FeedbackSubject, PASSAGE_LIMIT } from "@/forms/schemas"
import { FormRoutes } from "@/server/forms"

/** Feedback without the page's own checks, so a test can send what those would stop. */
const Payload = Schema.Struct({
	...FeedbackPayload.fields,
	email: Schema.optional(Schema.String),
	images: Schema.Uint8Array.pipe(Schema.Array, Schema.optionalKey),
	about: Schema.optionalKey(
		UiSchema.TaggedEnum({
			None: {},
			Passage: { text: Schema.String, headingId: Schema.NullOr(Schema.String) },
			Image: {
				src: Schema.String,
				caption: Schema.NullOr(Schema.String),
				headingId: Schema.NullOr(Schema.String),
			},
		}),
	),
})

const UncheckedForms = RpcGroup.make(
	Rpc.make("Feedback", { payload: Payload, success: FormResult }),
)

const decodeOperation = Schema.decodeUnknownPromise(
	Schema.fromJsonString(
		Schema.Struct({
			variables: Schema.Union([
				Schema.Struct({ input: Schema.Struct({ description: Schema.String }) }),
				Schema.Struct({
					contentType: Schema.String,
					filename: Schema.String,
					size: Schema.Finite,
				}),
			]),
		}),
	),
)

const STORAGE = "https://storage.example/"

const descriptions: Array<string> = []

const uploads: Array<{ url: string; headers: Headers; size: number }> = []

/** What the fake Linear does wrong. */
const broken = { uploads: new Set<string>(), issues: 0 }

/** Stands in for Linear and its storage, so no test reaches the real ones. */
const fakeLinear: typeof fetch = Object.assign(
	async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init)

		if (Str.startsWith(STORAGE)(request.url)) {
			const name = Str.replace(STORAGE, "")(request.url)

			if (broken.uploads.has(name)) return new Response("Forbidden", { status: 403 })
			const { byteLength } = await request.arrayBuffer()
			uploads.push({ url: request.url, headers: request.headers, size: byteLength })

			return new Response(null, { status: 200 })
		}

		if (request.url !== "https://api.linear.app/graphql")
			throw new Error(`Unexpected request to ${request.url}`)

		const { variables } = await decodeOperation(await request.text())

		if ("filename" in variables) {
			const { filename, contentType, size } = variables

			return Response.json({
				data: {
					fileUpload: {
						success: true,
						uploadFile: {
							uploadUrl: `${STORAGE}${filename}`,
							assetUrl: `https://uploads.linear.app/${filename}`,
							headers: [
								{ key: "x-goog-content-length-range", value: `${size},${size}` },
								{ key: "x-type", value: contentType },
							],
						},
					},
				},
			})
		}

		if (broken.issues > 0) {
			broken.issues -= 1

			return new Response("Busy", { status: 503 })
		}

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
	uploads.length = 0
	broken.uploads.clear()
	broken.issues = 0
})

const feedback = {
	title: "Feedback Form Submission",
	feedback: "The marker is wrong.",
	page: Option.none<string>(),
}

/** Sends feedback as a page does. The result is null when the Worker refuses it. */
const submit = async (payload: typeof Payload.Type, headers: Record<string, string> = {}) => {
	let status = 0

	const fetch: typeof globalThis.fetch = Object.assign(
		async (input: RequestInfo | URL, init?: RequestInit) => {
			const response = await handler(new Request(input, init))
			status = response.status

			return response
		},
		{ preconnect: () => {} },
	)

	const result = await RpcClient.make(UncheckedForms).pipe(
		Effect.flatMap(forms => forms.Feedback(payload)),
		Effect.catchCause(() => Effect.succeed(null)),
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

	return { status, result }
}

const send = async (...args: Parameters<typeof submit>) => {
	const { status, result } = await submit(...args)

	return { status, success: result?.success ?? false }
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

	const page = "/main-quests/bo6/terminus?utm=x#intro"

	const at = (hash: string) => `Page: <https://example.com/main-quests/bo6/terminus?utm=x#${hash}>`

	test("quotes the passage it is about and links to its heading", async () => {
		const about = FeedbackSubject.Passage({ text: "Turn on teh power.", headingId: "power" })
		expect(await send({ ...feedback, page: Option.some(page), about })).toEqual(accepted)
		expect(descriptions).toEqual([
			`> Turn on teh power.\n\nThe marker is wrong.\n\n---\n${at("power")}`,
		])
	})

	test("names the image it is about and links to it", async () => {
		const about = FeedbackSubject.Image({
			src: "/content/box.webp",
			caption: "The box",
			headingId: null,
		})

		expect(await send({ ...feedback, page: Option.some(page), about })).toEqual(accepted)
		expect(descriptions).toEqual([
			`Image: [The box](<https://example.com/content/box.webp>)\n\nThe marker is wrong.\n\n---\n${at("intro")}`,
		])
	})

	test.each([
		[
			"passage longer than the limit",
			{
				...FeedbackSubject.Passage({ text: "a", headingId: null }),
				text: Str.repeat(PASSAGE_LIMIT + 1)("a"),
			},
		],
		[
			"image of another site",
			{
				...FeedbackSubject.Image({ src: "/a.png", caption: null, headingId: null }),
				src: "//evil.example/a.png",
			},
		],
	] as const)("refuses a %s", async (_, about) => {
		expect(await send({ ...feedback, about })).toEqual({ status: 200, success: false })
		expect(descriptions).toEqual([])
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
		expect(await send({ ...feedback, email: "reader" })).toEqual({ status: 200, success: false })
		expect(descriptions).toHaveLength(2)
	})

	test("takes one form per request", async () => {
		const serialization = await RpcSerialization.RpcSerialization.pipe(
			Effect.provide(formsSerializationLayer),
			Effect.runPromise,
		)

		const payload = await Schema.encodePromise(serialization.codecFor(Payload))(feedback)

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

const png = (size = 100) => {
	const bytes = new Uint8Array(size)
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

	return bytes
}

const sendImages = (...images: ReadonlyArray<Uint8Array>) => submit({ ...feedback, images })

describe("feedback with images", () => {
	test("uploads them under names of its own and shows them in the issue", async () => {
		const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0)

		expect(await sendImages(png(), jpeg)).toMatchObject({ status: 200, result: { success: true } })
		expect(
			Arr.sort(
				Arr.map(uploads, ({ url }) => url),
				Order.String,
			),
		).toEqual([`${STORAGE}feedback-1.png`, `${STORAGE}feedback-2.jpg`])
		expect(descriptions).toEqual([
			"The marker is wrong.\n\n![Image 1](<https://uploads.linear.app/feedback-1.png>)\n\n![Image 2](<https://uploads.linear.app/feedback-2.jpg>)",
		])
	})

	test("sends the storage what Linear asks for, and never the key", async () => {
		await sendImages(png(123))
		const [upload] = uploads
		expect(upload?.size).toBe(123)
		expect(upload?.headers.get("content-type")).toBe("image/png")
		expect(upload?.headers.get("x-goog-content-length-range")).toBe("123,123")
		expect(upload?.headers.get("cache-control")).toBe("public, max-age=31536000")
		expect(upload?.headers.has("authorization")).toBe(false)
	})

	test("uploads once when creating the issue is retried", async () => {
		broken.issues = 2
		expect(await sendImages(png())).toMatchObject({ result: { success: true } })
		expect(uploads).toHaveLength(1)
		expect(descriptions).toHaveLength(1)
	})

	test("sends the message without an image that doesn't upload, and says so", async () => {
		broken.uploads.add("feedback-1.png")
		expect(await sendImages(png(), png())).toEqual({
			status: 200,
			result: {
				success: true,
				message: "We received your message, but only 1 of its 2 images.",
			},
		})
		expect(descriptions).toEqual([
			"The marker is wrong.\n\n![Image 1](<https://uploads.linear.app/feedback-2.png>)\n\nImages that could not be uploaded: 1",
		])

		broken.uploads.add("feedback-2.png")
		expect(await sendImages(png(), png())).toMatchObject({
			result: { success: true, message: "We received your message, but not its images." },
		})
	})

	test.each([
		["an SVG", [new TextEncoder().encode("<svg/>")]],
		["an image over the limit", [png(MAX_IMAGE_BYTES + 1)]],
		["too many images", Arr.makeBy(MAX_IMAGES + 1, () => png())],
	])("refuses %s", async (_, images) => {
		expect(await sendImages(...images)).toEqual({ status: 200, result: null })
		expect(uploads).toEqual([])
		expect(descriptions).toEqual([])
	})
})
