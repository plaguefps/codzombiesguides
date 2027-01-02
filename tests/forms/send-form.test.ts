import type { TFeedbackPayload } from "@/forms/schemas"
import { expect, it } from "@effect/vitest"
import { Array as Arr, Effect, Layer, Option } from "effect"
import { FetchHttpClient } from "effect/http"
import { Router } from "effect/ui"
import { HtmlFiles } from "effect/ui/html"
import { afterEach, vi } from "vite-plus/test"
import { AddImages, imageCommandsLayer, RemoveImages } from "@/forms/chosen-images"
import { imageProblems, MAX_IMAGE_BYTES } from "@/forms/images"
import { FeedbackSubject } from "@/forms/schemas"
import { FormSubmission, SendForm, sendFormLayer } from "@/forms/send-form"
import { AppRoute } from "@/routes"
import { fakeWorker } from "@/tests/forms/fake-worker"

/** Runs a test on a page of the site, whose feedback ends up in `sent`. */
const onPage = <A, E>(
	test: Effect.Effect<A, E, Router.Router | SendForm | AddImages | RemoveImages>,
	sent: Array<TFeedbackPayload> = [],
) => {
	// The Worker is called by its path, which Node has no page to resolve against.
	vi.stubGlobal("location", new URL("https://example.com"))

	const handler = fakeWorker(payload => {
		sent.push(payload)

		return { success: true, message: "Thanks!" }
	})

	const fetch: typeof globalThis.fetch = Object.assign(
		(input: RequestInfo | URL, init?: RequestInit) => handler(new Request(input, init)),
		{ preconnect: () => {} },
	)

	return test.pipe(
		Effect.provide(
			Layer.merge(sendFormLayer, imageCommandsLayer).pipe(
				Layer.provideMerge(Router.memory({ routes: AppRoute, url: "/maps/terminus#attic" })),
				Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
			),
		),
	)
}

const submission = (images: ReadonlyArray<string>) =>
	FormSubmission.Feedback({
		title: "Feedback",
		email: "",
		feedback: "Hello",
		about: FeedbackSubject.None(),
		images,
	})

const png = (name: string, size = 100) => {
	const bytes = new Uint8Array(size)
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

	return new File([bytes], name, { type: "image/png" })
}

const add = (...files: ReadonlyArray<File>) => AddImages.make({ files }).effect

afterEach(() => vi.restoreAllMocks())

it.effect("sends feedback with the address the page has by then", () => {
	const sent: Array<TFeedbackPayload> = []

	return onPage(
		Effect.gen(function* () {
			const router = yield* Router.Router
			yield* router.navigate("/maps/terminus?exclude=perk&utm_source=mail#attic")
			const result = yield* SendForm.make({ submission: submission([]) }).effect

			expect(result).toEqual({ success: true, message: "Thanks!" })
			expect(sent).toEqual([
				{
					title: "Feedback",
					email: "",
					feedback: "Hello",
					about: FeedbackSubject.None(),
					images: [],
					page: Option.some("/maps/terminus?exclude=perk#attic"),
				},
			])
		}),
		sent,
	)
})

it.effect("sends the chosen images with the feedback", () => {
	const sent: Array<TFeedbackPayload> = []

	return onPage(
		Effect.gen(function* () {
			const image = png("1.png", 123)
			const { images } = yield* add(image)
			yield* SendForm.make({ submission: submission(Arr.map(images, ({ url }) => url)) }).effect

			expect(sent).toHaveLength(1)
			const bytes = yield* HtmlFiles.readAsBytes(image)
			expect(sent[0]?.images).toEqual([bytes])
		}),
		sent,
	)
})

it.effect("says when an image can't be read any more", () => {
	const sent: Array<TFeedbackPayload> = []

	return onPage(
		Effect.gen(function* () {
			const image = png("1.png")
			const { images } = yield* add(image)

			vi.spyOn(image, "stream").mockReturnValue(
				new ReadableStream({
					start: controller =>
						controller.error(new DOMException("The file was moved", "NotReadableError")),
				}),
			)

			const result = yield* SendForm.make({
				submission: submission(Arr.map(images, ({ url }) => url)),
			}).effect

			expect(result).toEqual({ success: false, message: imageProblems.unreadable })
			expect(sent).toEqual([])
		}),
		sent,
	)
})

it.effect("adds only small images, up to the limit, and says why it left others out", () =>
	onPage(
		Effect.gen(function* () {
			const svg = yield* add(new File(["<svg/>"], "logo.png", { type: "image/png" }))
			expect(svg).toEqual({
				images: [],
				problem: imageProblems.notAnImage,
			})
			const big = yield* add(png("big.png", MAX_IMAGE_BYTES + 1))
			expect(big).toEqual({
				images: [],
				problem: imageProblems.tooLarge,
			})

			const first = yield* add(png("1.png"), png("2.png"))
			expect(first).toMatchObject({ images: [{ name: "1.png" }, { name: "2.png" }], problem: null })
			const third = yield* add(png("3.png"), png("4.png"))
			expect(third).toMatchObject({
				images: [{ name: "3.png" }],
				problem: imageProblems.tooMany,
			})

			yield* RemoveImages.make({ urls: Arr.map(first.images, ({ url }) => url) }).effect
			const fifth = yield* add(png("5.png"))
			expect(fifth).toMatchObject({ images: [{ name: "5.png" }], problem: null })
		}),
	),
)

it.effect("releases a preview with its image, and the rest with the form", () => {
	const revoked = vi.spyOn(URL, "revokeObjectURL")
	const urls: Array<string> = []

	return onPage(
		Effect.gen(function* () {
			const { images } = yield* add(png("1.png"), png("2.png"))
			urls.push(...Arr.map(images, ({ url }) => url))
			yield* RemoveImages.make({ urls: urls.slice(0, 1) }).effect
			expect(revoked.mock.calls).toEqual([[urls[0]]])
		}),
	).pipe(
		Effect.andThen(Effect.sync(() => expect(revoked.mock.calls).toEqual([[urls[0]], [urls[1]]]))),
	)
})

it.effect("reports a form that can't get through as failed", () =>
	Effect.gen(function* () {
		vi.stubGlobal("location", new URL("https://example.com"))

		const refuse: typeof globalThis.fetch = Object.assign(
			async () => new Response("Forbidden", { status: 403 }),
			{ preconnect: () => {} },
		)

		const result = yield* SendForm.make({
			submission: FormSubmission.Subscribe({ email: "reader@example.com" }),
		}).effect.pipe(
			Effect.provide(
				sendFormLayer.pipe(
					Layer.provideMerge(Router.memory({ routes: AppRoute, url: "/" })),
					Layer.provide(Layer.succeed(FetchHttpClient.Fetch, refuse)),
				),
			),
		)

		expect(result).toEqual({
			success: false,
			message: "We couldn't reach the site. Check your connection and try again.",
		})
	}),
)
