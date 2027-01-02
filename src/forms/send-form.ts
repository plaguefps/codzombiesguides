import { Effect, Layer, Option, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { RpcClient } from "effect/rpc"
import { Command, Router, UiSchema } from "effect/ui"
import { ChosenImages, chosenImagesLayer } from "@/forms/chosen-images"
import { imageProblems } from "@/forms/images"
import { FormResult, FORMS_PATH, FormsRpcs, formsSerializationLayer } from "@/forms/rpc"
import { ContactFormSchema, FeedbackFormSchema, NewsletterFormSchema } from "@/forms/schemas"

export const FormSubmission = UiSchema.TaggedEnum({
	/** `images` are the addresses that `ChosenImages` gave them. */
	Feedback: { ...FeedbackFormSchema.fields, images: Schema.Array(Schema.String) },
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
		const chosen = yield* ChosenImages

		/** Printed from its route, so it leaves out params that aren't the site's, such as a mail's tracking id. */
		const currentPage = () => {
			const { route, hash } = router.location()

			return `${router.routes.print(route)}${hash}`
		}

		return ({ submission }) =>
			FormSubmission.match(submission, {
				Feedback: ({ _tag, images: urls, ...form }) =>
					Effect.flatMap(chosen.bytesOf(urls), images =>
						forms.Feedback({ ...form, images, page: Option.some(currentPage()) }),
					).pipe(
						Effect.catchTag("FileReadError", () =>
							Effect.succeed({ success: false, message: imageProblems.unreadable }),
						),
					),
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
	// The same layer as a dialog's `imageCommandsLayer` has inside, so both see the same images.
	Layer.provide([FetchHttpClient.layer, formsSerializationLayer, chosenImagesLayer]),
)
