import { Array as Arr, Layer, Order, Record as Rec, Schema, String as Str } from "effect"
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http"
import { afterAll, beforeEach, describe, expect, test } from "vite-plus/test"
import { imageProblems, MAX_IMAGE_BYTES, MAX_IMAGES } from "@/forms/images"
import { FeedbackPayload, FeedbackSubject, PASSAGE_LIMIT } from "@/forms/schemas"
import { FormRoutes } from "@/server/forms"

type Payload = typeof FeedbackPayload.Encoded

const encodeJson = Schema.encodePromise(Schema.fromJsonString(Schema.Unknown))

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

const feedback = { title: "Feedback Form Submission", feedback: "The marker is wrong." }

const send = async (payload: Payload, headers: Record<string, string> = {}) => {
	const response = await handler(
		new Request("https://example.com/api/forms/feedback", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"sec-fetch-site": "same-origin",
				...headers,
			},
			body: await encodeJson(payload),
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

	const page = "/main-quests/bo6/terminus?utm=x#intro"

	const at = (hash: string) => `Page: <https://example.com/main-quests/bo6/terminus?utm=x#${hash}>`

	test("quotes the passage it is about and links to its heading", async () => {
		const about = FeedbackSubject.Passage({ text: "Turn on teh power.", headingId: "power" })
		expect(await send({ ...feedback, page, about })).toEqual(accepted)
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

		expect(await send({ ...feedback, page, about })).toEqual(accepted)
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
		expect(await send({ ...feedback, about })).toEqual({ status: 400, success: false })
		expect(descriptions).toEqual([])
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

const png = (size = 100) => {
	const bytes = new Uint8Array(size)
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

	return new File([bytes], "../../<b>.svg", { type: "image/svg+xml" })
}

const sendForm = async (
	images: ReadonlyArray<File>,
	fields: Readonly<Record<string, string>> = {
		feedback: '{"title":"Feedback","feedback":"The marker is wrong."}',
	},
	headers: Record<string, string> = {},
) => {
	const body = new FormData()

	for (const [name, value] of Rec.toEntries(fields)) body.append(name, value)

	for (const image of images) body.append("image", image)

	const response = await handler(
		new Request("https://example.com/api/forms/feedback/images", {
			method: "POST",
			headers: { "sec-fetch-site": "same-origin", ...headers },
			body,
		}),
	)

	return { status: response.status, result: response.ok ? await response.json() : null }
}

const refusal = (message: string) => ({ status: 200, result: { success: false, message } })

describe("feedback with images", () => {
	test("uploads them under names of its own and shows them in the issue", async () => {
		const jpeg = new File([Uint8Array.of(0xff, 0xd8, 0xff, 0xe0)], "photo.png", {
			type: "image/png",
		})

		expect(await sendForm([png(), jpeg])).toMatchObject({ status: 200, result: { success: true } })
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
		await sendForm([png(123)])
		const [upload] = uploads
		expect(upload?.size).toBe(123)
		expect(upload?.headers.get("content-type")).toBe("image/png")
		expect(upload?.headers.get("x-goog-content-length-range")).toBe("123,123")
		expect(upload?.headers.get("cache-control")).toBe("public, max-age=31536000")
		expect(upload?.headers.has("authorization")).toBe(false)
	})

	test("uploads once when creating the issue is retried", async () => {
		broken.issues = 2
		expect(await sendForm([png()])).toMatchObject({ result: { success: true } })
		expect(uploads).toHaveLength(1)
		expect(descriptions).toHaveLength(1)
	})

	test("sends the message without an image that doesn't upload, and says so", async () => {
		broken.uploads.add("feedback-1.png")
		expect(await sendForm([png(), png()])).toEqual({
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
		expect(await sendForm([png(), png()])).toMatchObject({
			result: { success: true, message: "We received your message, but not its images." },
		})
	})

	test.each([
		[
			"an SVG that claims to be a PNG",
			[new File(["<svg/>"], "a.png", { type: "image/png" })],
			imageProblems.notAnImage,
		],
		["an image over the limit", [png(MAX_IMAGE_BYTES + 1)], imageProblems.tooLarge],
		["too many images", Arr.makeBy(MAX_IMAGES + 1, () => png()), imageProblems.tooMany],
	])("refuses %s, with the reason", async (_, images, message) => {
		expect(await sendForm(images)).toEqual(refusal(message))
		expect(uploads).toEqual([])
		expect(descriptions).toEqual([])
	})

	test("refuses a form it can't read", async () => {
		const message = "We couldn't read your feedback! Please try again."
		expect(await sendForm([png()], {})).toEqual(refusal(message))
		expect(await sendForm([png()], { feedback: "{" })).toEqual(refusal(message))
		expect(descriptions).toEqual([])
	})

	test("stops reading a body once it is too large", async () => {
		const chunk = new Uint8Array(await png(1024 * 1024).arrayBuffer())
		let sent = 0

		const body = new ReadableStream<Uint8Array>({
			pull: controller => {
				controller.enqueue(
					sent === 0
						? new TextEncoder().encode(
								'--x\r\nContent-Disposition: form-data; name="image"; filename="a"\r\nContent-Type: image/png\r\n\r\n',
							)
						: chunk,
				)
				sent += 1

				if (sent > 200) controller.close()
			},
		})

		// Node asks for `duplex`, which the DOM's types don't know.
		const init = { method: "POST", body, duplex: "half" }

		const response = await handler(
			new Request(new Request("https://example.com/api/forms/feedback/images", init), {
				headers: {
					"sec-fetch-site": "same-origin",
					"content-type": "multipart/form-data; boundary=x",
				},
			}),
		)

		expect(await response.json()).toEqual({ success: false, message: imageProblems.tooLarge })
		expect(sent).toBeLessThan(20)
	})

	test("refuses other sites", async () => {
		expect(await sendForm([png()], undefined, { "sec-fetch-site": "cross-site" })).toEqual({
			status: 403,
			result: null,
		})
		expect(uploads).toEqual([])
	})
})
