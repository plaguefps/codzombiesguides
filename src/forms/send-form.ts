import { Effect, Layer, Option } from "effect"
import { FetchHttpClient } from "effect/http"
import { RpcClient } from "effect/rpc"
import { Command, Router, UiSchema } from "effect/ui"
import { FormResult, FORMS_PATH, FormsRpcs, formsSerializationLayer } from "@/forms/rpc"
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
		const forms = yield* RpcClient.make(FormsRpcs)
		const router = yield* Router.Router

		/** Printed from its route, so it leaves out params that aren't the site's, such as a mail's tracking id. */
		const currentPage = () => {
			const { route, hash } = router.location()

			return `${router.routes.print(route)}${hash}`
		}

		return ({ submission }) =>
			FormSubmission.match(submission, {
				Feedback: ({ _tag, ...form }) =>
					forms.Feedback({ ...form, page: Option.some(currentPage()) }),
				Contact: ({ _tag, ...payload }) => forms.Contact(payload),
				Subscribe: ({ _tag, ...payload }) => forms.Subscribe(payload),
				Unsubscribe: ({ _tag, ...payload }) => forms.Unsubscribe(payload),
			}).pipe(
				Effect.orDie,
				Effect.catchDefect(() =>
					Effect.succeed({
						success: false,
						message: "We couldn't reach the site. Check your connection and try again.",
					}),
				),
			)
	}),
).pipe(
	Layer.provide(RpcClient.layerProtocolHttp({ url: FORMS_PATH })),
	Layer.provide([FetchHttpClient.layer, formsSerializationLayer]),
)
