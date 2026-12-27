import { Array as Arr, Effect, Layer, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Command, Router, UiSchema } from "effect/ui"
import { FormResult, FormsApi } from "@/forms/api"
import { ChosenImages, chosenImagesLayer } from "@/forms/chosen-images"
import {
	ContactFormSchema,
	FeedbackFormSchema,
	FeedbackPayload,
	NewsletterFormSchema,
	type TFeedbackPayload,
} from "@/forms/schemas"

const encodeFeedback = Schema.encodeEffect(Schema.fromJsonString(FeedbackPayload))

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
		const api = yield* HttpApiClient.make(FormsApi)
		const router = yield* Router.Router
		const chosen = yield* ChosenImages

		/** Printed from its route, so it leaves out params that aren't the site's, such as a mail's tracking id. */
		const currentPage = () => {
			const { route, hash } = router.location()

			return `${router.routes.print(route)}${hash}`
		}

		const sendFeedback = Effect.fnUntraced(function* (
			feedback: TFeedbackPayload,
			urls: ReadonlyArray<string>,
		) {
			if (Arr.isReadonlyArrayEmpty(urls)) return yield* api.feedback({ payload: feedback })
			const encoded = yield* encodeFeedback(feedback)
			const payload = new FormData()
			payload.append("feedback", encoded)

			// A file's own name may say more than the visitor means to.
			for (const file of yield* chosen.filesOf(urls)) payload.append("image", file, "image")

			return yield* api.feedbackWithImages({ payload })
		}, Effect.orDie)

		return ({ submission }) =>
			FormSubmission.match(submission, {
				Feedback: ({ _tag, images, ...form }) =>
					sendFeedback({ ...form, page: currentPage() }, images),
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
).pipe(
	// The same layer as a dialog's `imageCommandsLayer` has inside, so both see the same images.
	Layer.provide([FetchHttpClient.layer, chosenImagesLayer]),
)
