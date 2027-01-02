import { Schema } from "effect"
import { Rpc, RpcGroup, RpcSerialization } from "effect/rpc"
import { MAX_IMAGE_BYTES, MAX_IMAGES } from "@/forms/images"
import { ContactFormSchema, FeedbackPayload, NewsletterFormSchema } from "@/forms/schemas"

/** What the visitor reads in a toast after sending a form. */
export const FormResult = Schema.Struct({ success: Schema.Boolean, message: Schema.String })

export type FormResult = typeof FormResult.Type

/** The site's forms, which its pages send to the Worker. */
export class FormsRpcs extends RpcGroup.make(
	Rpc.make("Feedback", { payload: FeedbackPayload, success: FormResult }),
	Rpc.make("Contact", { payload: ContactFormSchema, success: FormResult }),
	Rpc.make("Subscribe", { payload: NewsletterFormSchema, success: FormResult }),
	Rpc.make("Unsubscribe", { payload: NewsletterFormSchema, success: FormResult }),
) {}

export const FORMS_PATH = "/api/rpc/forms"

/** The largest form, which is feedback with all its images and 2 MB for the rest. */
export const MAX_FORM_BYTES = MAX_IMAGES * MAX_IMAGE_BYTES + 2 * 1024 * 1024

/**
 * How forms travel. The page and the Worker have to agree on it, so a page opened before this
 * changes can't send its forms until it is reloaded. New optional fields are fine. JSON would make
 * images a third larger, and the Worker would need room for them as text too.
 */
export const formsSerializationLayer = RpcSerialization.layerSchemaBinary({
	maxFrameSize: MAX_FORM_BYTES,
})
