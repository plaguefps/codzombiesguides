import { Effect, Layer, Option, Schema, String as Str } from "effect"
import { HttpServerResponse } from "effect/http"
import {
	HttpApi,
	HttpApiBuilder,
	HttpApiEndpoint,
	HttpApiGroup,
	HttpApiSchema,
} from "effect/http-api"
import { AppRoute } from "@/routes"
import { subscribeEmail, unsubscribeEmail } from "@/server/email"
import { emailLayer } from "@/server/services/emails"
import { NewsletterTokens, newsletterTokensLayer } from "@/server/services/newsletter-tokens"

const links = {
	subscribe: {
		verify: (token: string) =>
			NewsletterTokens.pipe(Effect.flatMap(tokens => tokens.verifySubscribe(token))),
		confirm: subscribeEmail,
		success: AppRoute.SubscribeSuccess.href(),
		error: (message: string) => AppRoute.SubscribeError.href({ search: { message } }),
		failure:
			"We were unable to subscribe your email to our newsletter due to a technical issue on our end. Please try again or request a new subscribe token. We're sorry for the inconvenience!",
	},
	unsubscribe: {
		verify: (token: string) =>
			NewsletterTokens.pipe(Effect.flatMap(tokens => tokens.verifyUnsubscribe(token))),
		confirm: unsubscribeEmail,
		success: AppRoute.UnsubscribeSuccess.href(),
		error: (message: string) => AppRoute.UnsubscribeError.href({ search: { message } }),
		failure:
			"We were unable to unsubscribe your email from our newsletter due to a technical issue on our end. Please try again or request a new unsubscribe token. We're sorry for the inconvenience!",
	},
}

/** The address of the page that tells the reader how following their link went. */
const follow = Effect.fnUntraced(
	function* (action: keyof typeof links, token: string) {
		const { verify, confirm, success } = links[action]
		const email = yield* verify(token)

		yield* confirm(email)

		return success
	},
	(self, action) => {
		const { error, failure } = links[action]

		return self.pipe(
			Effect.withLogSpan(`newsletter_${action}_link`),
			// oxlint-disable-next-line effecttsgo/strict-effect-provide -- The keys are read per request, so a missing one fails this link and not the whole site.
			Effect.provide(Layer.merge(emailLayer, newsletterTokensLayer)),
			Effect.tapCause(cause => Effect.logError(cause)),
			Effect.catchTags({
				TokenExpirationError: () =>
					Effect.succeed(error(`The ${action} token used has expired. Please request a new one.`)),
				TokenVerificationError: () =>
					Effect.succeed(error(`The ${action} token used is invalid. Please request a new one.`)),
			}),
			Effect.catchCause(() => Effect.succeed(error(failure))),
		)
	},
)

const link = {
	query: { token: Schema.optionalKey(Schema.String) },
	success: HttpApiSchema.Empty(302),
}

class NewsletterApiGroup extends HttpApiGroup.make("newsletter")
	.add(
		HttpApiEndpoint.get("subscribe", "/subscribe", link),
		HttpApiEndpoint.get("unsubscribe", "/unsubscribe", link),
	)
	.prefix("/api/newsletter") {}

/** The links in the newsletter's emails. Mail apps open them, so they can't be RPCs as the forms are. */
class NewsletterApi extends HttpApi.make("newsletter").add(NewsletterApiGroup) {}

const open = (action: keyof typeof links, token: string | undefined) =>
	Option.fromUndefinedOr(token).pipe(
		Option.filter(Str.isNonEmpty),
		Option.match({
			onNone: () => Effect.succeed(links[action].error("Missing Token")),
			onSome: token => follow(action, token),
		}),
		Effect.map(page => HttpServerResponse.redirect(page)),
	)

const NewsletterHandlers = HttpApiBuilder.group(NewsletterApi, "newsletter", handlers =>
	handlers.handleAll({
		subscribe: ({ query }) => open("subscribe", query.token),
		unsubscribe: ({ query }) => open("unsubscribe", query.token),
	}),
)

export const NewsletterLinkRoutes = HttpApiBuilder.layer(NewsletterApi).pipe(
	Layer.provide(NewsletterHandlers),
)
