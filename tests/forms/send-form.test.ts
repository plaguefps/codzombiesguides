import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Router } from "effect/ui"
import { vi } from "vite-plus/test"
import { FeedbackSubject } from "@/forms/schemas"
import { FormSubmission, SendForm, sendFormLayer } from "@/forms/send-form"
import { AppRoute } from "@/routes"

it.effect("sends feedback with the address the page has by then", () => {
	const bodies: Array<string> = []

	// The API is called by its path, which Node has no page to resolve against.
	vi.stubGlobal("location", new URL("https://example.com"))

	const fetch: typeof globalThis.fetch = Object.assign(
		async (input: RequestInfo | URL, init?: RequestInit) => {
			bodies.push(await new Request(input, init).text())

			return Response.json({ success: true, message: "Thanks!" })
		},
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
		expect(bodies).toEqual([
			'{"title":"Feedback","email":"","feedback":"Hello","about":{"_tag":"None"},"page":"/maps/terminus?exclude=perk#attic"}',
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
