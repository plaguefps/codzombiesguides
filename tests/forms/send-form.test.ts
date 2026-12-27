import { expect, it } from "@effect/vitest"
import { Array as Arr, Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Router } from "effect/ui"
import { afterEach, vi } from "vite-plus/test"
import { AddImages, imageCommandsLayer, RemoveImages } from "@/forms/chosen-images"
import { imageProblems, MAX_IMAGE_BYTES } from "@/forms/images"
import { FeedbackSubject } from "@/forms/schemas"
import { FormSubmission, SendForm, sendFormLayer } from "@/forms/send-form"
import { AppRoute } from "@/routes"

/** Runs a test on a page of the site, whose requests `answer` gets. */
const onPage = <A, E>(
	test: Effect.Effect<A, E, Router.Router | SendForm | AddImages | RemoveImages>,
	answer: (request: Request) => Promise<void>,
) => {
	// The API is called by its path, which Node has no page to resolve against.
	vi.stubGlobal("location", new URL("https://example.com"))

	const fetch: typeof globalThis.fetch = Object.assign(
		async (input: RequestInfo | URL, init?: RequestInit) => {
			await answer(new Request(input, init))

			return Response.json({ success: true, message: "Thanks!" })
		},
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
	const bodies: Array<string> = []

	return onPage(
		Effect.gen(function* () {
			const router = yield* Router.Router
			yield* router.navigate("/maps/terminus?exclude=perk&utm_source=mail#attic")
			const result = yield* SendForm.make({ submission: submission([]) }).effect

			expect(result).toEqual({ success: true, message: "Thanks!" })
			expect(bodies).toEqual([
				'{"title":"Feedback","email":"","feedback":"Hello","about":{"_tag":"None"},"page":"/maps/terminus?exclude=perk#attic"}',
			])
		}),
		async request => {
			bodies.push(await request.text())
		},
	)
})

it.effect("sends the chosen images beside the feedback, without their names", () => {
	const forms: Array<FormData> = []

	return onPage(
		Effect.gen(function* () {
			const { images } = yield* add(png("my bank account.png", 123))
			yield* SendForm.make({ submission: submission(Arr.map(images, ({ url }) => url)) }).effect

			const [form] = forms
			expect(form?.get("feedback")).toContain('"feedback":"Hello"')
			expect(form?.getAll("image")).toHaveLength(1)
			expect(form?.get("image")).toMatchObject({ name: "image", size: 123, type: "image/png" })
		}),
		async request => {
			forms.push(await request.formData())
		},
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
		async () => {},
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
		async () => {},
	).pipe(
		Effect.andThen(Effect.sync(() => expect(revoked.mock.calls).toEqual([[urls[0]], [urls[1]]]))),
	)
})
