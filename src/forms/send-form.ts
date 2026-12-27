import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Command, Router, UiSchema } from "effect/ui"
import { FormResult, FormsApi } from "@/forms/api"
import { ContactFormSchema, FeedbackFormSchema, NewsletterFormSchema } from "@/forms/schemas"

export const FormSubmission = UiSchema.TaggedEnum({
	Feedback: FeedbackFormSchema.fields,
	Contact: ContactFormSchema.fields,
	Subscribe: NewsletterFormSchema.fields,
	Unsubscribe: NewsletterFormSchema.fields,
})

export type FormSubmission = typeof FormSubmission.Type

/** Sends a form to the Worker. A request that can't get through is a failed result too, so a form has one thing to show. */
export class SendForm extends Command.Service<SendForm>()("forms/SendForm", {
	args: { submission: FormSubmission },
	success: FormResult,
}) {}

export const sendFormLayer = SendForm.toLayer(
	Effect.gen(function* () {
		const api = yield* HttpApiClient.make(FormsApi)
		const router = yield* Router.Router

		/** Printed from its route, so it leaves out params that aren't the site's, such as a mail's tracking id. */
		const currentPage = () => {
			const { route, hash } = router.location()

			return `${router.routes.print(route)}${hash}`
		}

		return ({ submission }) =>
			FormSubmission.match(submission, {
				Feedback: ({ _tag, ...form }) =>
					api.feedback({ payload: { ...form, page: currentPage() } }).pipe(Effect.orDie),
				Contact: ({ _tag, ...payload }) => api.contact({ payload }).pipe(Effect.orDie),
				Subscribe: ({ _tag, ...payload }) => api.subscribe({ payload }).pipe(Effect.orDie),
				Unsubscribe: ({ _tag, ...payload }) => api.unsubscribe({ payload }).pipe(Effect.orDie),
			}).pipe(
				Effect.catchDefect(() =>
					Effect.succeed({
						success: false,
						message: "We couldn't reach the site. Check your connection and try again.",
					}),
				),
			)
	}),
).pipe(Layer.provide(FetchHttpClient.layer))
