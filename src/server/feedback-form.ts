import type { Stream } from "effect"
import { Array as Arr, Effect, Match, Option, Schema, Stream as Streams } from "effect"
import { Multipart } from "effect/http"
import { imageProblems, imageTypeOf } from "@/forms/images"
import { FeedbackPayload } from "@/forms/schemas"

/** An image whose bytes were checked to be of its type. */
export interface FeedbackImage {
	readonly contentType: string
	readonly extension: string
	readonly bytes: Uint8Array
}

export class FeedbackFormError extends Schema.TaggedError<
	FeedbackFormError,
	{ readonly brand: unique symbol }
>()("FeedbackFormError", {
	/** What the visitor reads. */
	message: Schema.String,
}) {}

const decodeFeedback = Schema.decodeEffect(Schema.fromJsonString(FeedbackPayload))

const unreadable = FeedbackFormError.make({
	message: "We couldn't read your feedback! Please try again.",
})

const refused = ({ reason }: Multipart.MultipartError) =>
	FeedbackFormError.make({
		message: Match.value(reason._tag).pipe(
			Match.when("TooManyParts", () => imageProblems.tooMany),
			Match.when("FileTooLarge", () => imageProblems.tooLarge),
			Match.when("BodyTooLarge", () => imageProblems.tooLarge),
			Match.when("FieldTooLarge", () => "Your message is too long."),
			Match.orElse(() => unreadable.message),
		),
	})

/**
 * Reads the parts of feedback with images. The endpoint's limits end the stream as soon as a part is
 * too large, so nothing past them is held in memory.
 */
export const readFeedbackForm = Effect.fnUntraced(
	function* (parts: Stream.Stream<Multipart.Part, Multipart.MultipartError>) {
		const read = yield* parts.pipe(
			Streams.mapEffect(
				Effect.fnUntraced(function* (part) {
					if (Multipart.isField(part))
						return part.key === "feedback" ? { data: yield* decodeFeedback(part.value) } : {}

					const bytes = yield* part.contentEffect
					const type = imageTypeOf(bytes)

					if (Option.isNone(type))
						return yield* FeedbackFormError.make({ message: imageProblems.notAnImage })

					const { contentType, extension } = type.value

					return { image: { contentType, extension, bytes } }
				}),
			),
			Streams.runCollect,
		)

		const data = Arr.findFirst(read, ({ data }) => Option.fromUndefinedOr(data))

		if (Option.isNone(data)) return yield* unreadable

		return {
			data: data.value,
			images: Arr.flatMap(read, ({ image }) => (image === undefined ? [] : [image])),
		}
	},
	Effect.catchTags({
		MultipartError: refused,
		SchemaError: () => unreadable,
	}),
)
