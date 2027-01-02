import type { TFeedbackPayload } from "@/forms/schemas"
import { expect, it } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import { FetchHttpClient } from "effect/http"
import { Router } from "effect/ui"
import { vi } from "vite-plus/test"
import { FeedbackSubject } from "@/forms/schemas"
import { FormSubmission, SendForm, sendFormLayer } from "@/forms/send-form"
import { AppRoute } from "@/routes"
import { fakeWorker } from "@/tests/forms/fake-worker"

it.effect("sends feedback with the address the page has by then", () => {
	const sent: Array<TFeedbackPayload> = []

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

	return Effect.gen(function* () {
		const router = yield* Router.Router
		yield* router.navigate("/maps/terminus?exclude=perk&utm_source=mail#attic")

		const result = yield* SendForm.make({
			submission: FormSubmission.Feedback({
				title: "Feedback",
				email: "",
				feedback: "Hello",
				about: FeedbackSubject.None(),
			}),
		}).effect

		expect(result).toEqual({ success: true, message: "Thanks!" })
		expect(sent).toEqual([
			{
				title: "Feedback",
				email: "",
				feedback: "Hello",
				about: FeedbackSubject.None(),
				page: Option.some("/maps/terminus?exclude=perk#attic"),
			},
		])
	}).pipe(
		Effect.provide(
			sendFormLayer.pipe(
				Layer.provideMerge(Router.memory({ routes: AppRoute, url: "/" })),
				Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
			),
		),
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
