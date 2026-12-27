import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { MAX_IMAGE_BYTES, MAX_IMAGES } from "@/forms/images"
import { ContactFormSchema, FeedbackPayload, NewsletterFormSchema } from "@/forms/schemas"

/** The longest feedback that comes with images, apart from the images. */
const MAX_FEEDBACK_BYTES = 1024 * 1024

/** What the visitor reads in a toast after sending a form. */
export const FormResult = Schema.Struct({ success: Schema.Boolean, message: Schema.String })

export type FormResult = typeof FormResult.Type

class FormsApiGroup extends HttpApiGroup.make("forms", { topLevel: true })
	.add(
		HttpApiEndpoint.post("feedback", "/feedback", {
			payload: FeedbackPayload,
			success: FormResult,
		}),
		// Apart from the other, so feedback without images stays JSON, as a page loaded before a deploy sends it.
		HttpApiEndpoint.post("feedbackWithImages", "/feedback/images", {
			payload: Schema.Struct({
				/** A `FeedbackPayload` as JSON. */
				feedback: Schema.String,
				image: Schema.Unknown,
			}).pipe(
				// A stream, as the Worker has no file system to keep the parts in.
				HttpApiSchema.asMultipartStream({
					maxParts: MAX_IMAGES + 1,
					maxFieldSize: MAX_FEEDBACK_BYTES,
					maxFileSize: MAX_IMAGE_BYTES,
					maxTotalSize: MAX_IMAGES * MAX_IMAGE_BYTES + 2 * MAX_FEEDBACK_BYTES,
				}),
			),
			success: FormResult,
		}),
		HttpApiEndpoint.post("contact", "/contact", {
			payload: ContactFormSchema,
			success: FormResult,
		}),
		HttpApiEndpoint.post("subscribe", "/subscribe", {
			payload: NewsletterFormSchema,
			success: FormResult,
		}),
		HttpApiEndpoint.post("unsubscribe", "/unsubscribe", {
			payload: NewsletterFormSchema,
			success: FormResult,
		}),
	)
	.prefix("/api/forms") {}

export class FormsApi extends HttpApi.make("forms").add(FormsApiGroup) {}
