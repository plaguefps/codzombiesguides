import type { FormResult } from "@/forms/rpc"
import type { ContactFormSchema, TFeedbackPayload } from "@/forms/schemas"
import { ByteSize, Config, Effect, Layer, Option, Predicate, Schedule, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { RpcSerialization, RpcServer } from "effect/rpc"
import { FORMS_PATH, FormsRpcs, formsSerializationLayer, MAX_FORM_BYTES } from "@/forms/rpc"
import { newsletterAcknowledgements, newsletterRequest, sendContactEmail } from "@/server/email"
import { requestOrigin } from "@/server/public-origin"
import { emailLayer } from "@/server/services/emails"
import { issueTrackerLayer, IssueTracker } from "@/server/services/issue-tracker"
import { newsletterTokensLayer } from "@/server/services/newsletter-tokens"

/**
 * A path on this site. Two slashes would lead to another host. Without spaces, control characters,
 * angle brackets or backslashes, which browsers read as slashes, it can't end the link it is put in.
 */
const PagePath = Schema.String.pipe(
	Schema.check(
		// The longest address the site makes, a map with every marker hidden, has about 1,700 characters.
		Schema.isMaxLength(4096),
		Schema.isPattern(/^\/(?!\/)[^\s\p{Cc}<>\\]*$/u),
	),
)

const decodePagePath = Schema.decodeOption(PagePath)

export const submitFeedback = Effect.fnUntraced(function* (
	{ page, ...form }: TFeedbackPayload,
	origin: string,
) {
	const issueTracker = yield* IssueTracker
	const path = Option.flatMap(page, decodePagePath)

	if (Option.isSome(page) && Option.isNone(path))
		yield* Effect.logWarning("Left a bad page path out of feedback")

	yield* issueTracker.createIssue({
		...form,
		page: Option.map(path, path => new URL(path, origin)),
	})

	return {
		success: true,
		message: "Thank you for submitting! Your submission has been received.",
	}
})

const failed = (message: string): FormResult => ({ success: false, message })

/** Playwright sets this, so a test never sends a real email. */
const mocksEmail = Config.String("E2E_MOCK_EMAIL").pipe(
	Config.option,
	Config.map(Option.contains("success")),
	Effect.orDie,
)

const feedback = (data: TFeedbackPayload, origin: string): Effect.Effect<FormResult> =>
	submitFeedback(data, origin).pipe(
		Effect.retry({
			while: Predicate.isTagged("CreateIssueError"),
			times: 3,
			schedule: Schedule.fixed("200 millis"),
		}),
		Effect.timeout("10 seconds"),
		// The keys are read per request, so a missing one fails this form and not the whole site.
		// oxlint-disable-next-line effecttsgo/strict-effect-provide
		Effect.provide(issueTrackerLayer),
		Effect.tapCause(cause => Effect.logError(cause)),
		Effect.catchTag("TimeoutError", () =>
			Effect.succeed(failed("Feedback submission took too long to execute. Please try again.")),
		),
		Effect.catchCause(() =>
			Effect.succeed(failed("We were unable to collect your feedback! Please try again.")),
		),
	)

const contact = Effect.fnUntraced(function* (
	data: typeof ContactFormSchema.Type,
): Effect.fn.Return<FormResult> {
	if (yield* mocksEmail) return { success: true, message: `Feedback received from ${data.email}.` }

	return yield* sendContactEmail(data).pipe(
		Effect.retry({
			while: Predicate.isTagged("ResendError"),
			times: 3,
			schedule: Schedule.fixed("200 millis"),
		}),
		Effect.timeout("10 seconds"),
		// oxlint-disable-next-line effecttsgo/strict-effect-provide -- Read per request, as above.
		Effect.provide(emailLayer),
		Effect.tapCause(cause => Effect.logError(cause)),
		Effect.catchTag("TimeoutError", () =>
			Effect.succeed(failed("Contact form submission took too long to execute. Please try again.")),
		),
		Effect.catchCause(() =>
			Effect.succeed(
				failed(
					"Contact form submission failed due to a technical issue on our end. Please try again.",
				),
			),
		),
	)
})

/**
 * Asks for a confirmation email. The answer is the same whether or not one was sent, so nobody can
 * use the form to learn who subscribes.
 */
export const newsletter = Effect.fnUntraced(function* (
	action: "subscribe" | "unsubscribe",
	email: string,
	serverUrl: string,
): Effect.fn.Return<FormResult> {
	if (yield* mocksEmail) return newsletterAcknowledgements[action]

	return yield* newsletterRequest(action, email, serverUrl).pipe(
		// oxlint-disable-next-line effecttsgo/strict-effect-provide -- Read per request, as above.
		Effect.provide(Layer.merge(emailLayer, newsletterTokensLayer)),
		Effect.catchCause(cause => Effect.logError("Newsletter request failed", cause)),
		Effect.as(newsletterAcknowledgements[action]),
	)
})

const siteOrigin = Effect.map(HttpServerRequest.HttpServerRequest, requestOrigin)

const FormsHandlers = RpcServer.layerHandlersHttp(FormsRpcs, {
	Feedback: payload => Effect.flatMap(siteOrigin, origin => feedback(payload, origin)),
	Contact: contact,
	Subscribe: ({ email }) =>
		Effect.flatMap(siteOrigin, origin => newsletter("subscribe", email, origin)),
	Unsubscribe: ({ email }) =>
		Effect.flatMap(siteOrigin, origin => newsletter("unsubscribe", email, origin)),
})

/**
 * Whether a request came from a page of this site. Browsers send `Sec-Fetch-Site`, the older ones
 * `Origin` or at least `Referer`, and a page can't change any of them. Without all three it's refused.
 */
const isFromThisSite = ({ headers, originalUrl }: HttpServerRequest.HttpServerRequest) => {
	const fetchSite = headers["sec-fetch-site"]

	if (Predicate.isNotUndefined(fetchSite)) return fetchSite === "same-origin"

	const sender = headers["origin"] ?? headers["referer"] ?? ""

	return URL.parse(sender)?.origin === new URL(originalUrl).origin
}

/** Refuses other sites, and stops reading a form once it is too large. */
const guardForms = HttpRouter.middleware(app =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest

		return isFromThisSite(request)
			? yield* Effect.provideService(
					app,
					HttpServerRequest.MaxBodySize,
					ByteSize.bytes(MAX_FORM_BYTES),
				)
			: HttpServerResponse.text("Forbidden", { status: 403 })
	}),
).layer

/** Takes one form per request, as a page sends them. The format has room for thousands, all run at once. */
const oneFormLayer = Layer.effect(
	RpcSerialization.RpcSerialization,
	RpcSerialization.RpcSerialization.pipe(
		Effect.map(serialization =>
			RpcSerialization.RpcSerialization.of({
				...serialization,
				makeUnsafe: options => {
					const parser = serialization.makeUnsafe(options)

					return {
						...parser,
						decode: data => {
							const messages = parser.decode(data)

							// The server answers what a parser throws as an error of the whole request.
							if (messages.length > 1) throw new Error("A request takes one form")

							return messages
						},
					}
				},
			}),
		),
	),
).pipe(Layer.provide(formsSerializationLayer))

/** The procedures behind the site's forms, for pages of this site only. */
export const FormRoutes = RpcServer.layerHttp({
	group: FormsRpcs,
	path: FORMS_PATH,
	protocol: "http",
}).pipe(Layer.provide([FormsHandlers, oneFormLayer, guardForms]))
