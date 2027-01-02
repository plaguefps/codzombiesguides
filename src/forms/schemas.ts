import { Effect, Schema } from "effect"
import { UiSchema } from "effect/ui"
import { ImageBytes, MAX_IMAGES } from "@/forms/images"

export const EMAIL_PATTERN = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*$/

const emailGroup = Schema.makeFilterGroup(
	[
		Schema.isMaxLength(256, { message: "Email must be shorter than 256 characters." }),
		Schema.isTrimmed({ message: "Email must not contain any leading or trailing whitespace" }),
		Schema.isPattern(EMAIL_PATTERN, {
			message: "Please enter a valid email address.",
		}),
	],
	{
		title: "email",
		description: "represents a valid email address.",
	},
)

const RequiredEmailSchema = Schema.String.pipe(Schema.check(emailGroup))

const isEmail = Schema.is(RequiredEmailSchema)

/** One string, as the forms' binary format can't tell the strings of a union apart. */
const OptionalEmailSchema = Schema.optional(
	Schema.String.pipe(
		Schema.check(
			Schema.makeFilter(email => email === "" || isEmail(email) || "Please enter a valid email."),
		),
	),
)

/**
 * A path on this site. Two slashes would lead to another host. Without spaces, control characters,
 * angle brackets or backslashes, which browsers read as slashes, it can't end the link it is put in.
 */
export const SitePath = Schema.String.pipe(
	Schema.check(
		// The longest address the site makes, a map with every marker hidden, has about 1,700 characters.
		Schema.isMaxLength(4096),
		Schema.isPattern(/^\/(?!\/)[^\s\p{Cc}<>\\]*$/u),
	),
)

/** The longest quote feedback takes, in characters. */
export const PASSAGE_LIMIT = 500

/** The `id` of the nearest heading above, or null at the top of a guide. */
const HeadingId = Schema.NullOr(
	Schema.String.pipe(Schema.check(Schema.isPattern(/^[^\s\p{Cc}<>]{1,256}$/u))),
)

/** What part of a guide feedback is about. */
export const FeedbackSubject = UiSchema.TaggedEnum({
	None: {},
	Passage: {
		text: Schema.NonEmptyString.pipe(Schema.check(Schema.isMaxLength(PASSAGE_LIMIT))),
		headingId: HeadingId,
	},
	Image: {
		src: SitePath,
		caption: Schema.NullOr(Schema.String.pipe(Schema.check(Schema.isMaxLength(1000)))),
		headingId: HeadingId,
	},
})

export type FeedbackSubject = typeof FeedbackSubject.Type

export const FeedbackFormSchema = Schema.Struct({
	title: Schema.NonEmptyString,
	email: OptionalEmailSchema,
	feedback: Schema.NonEmptyString.annotate({
		message: "Feedback is required.",
	}),
	about: FeedbackSubject,
})

export const FeedbackPayload = Schema.Struct({
	...FeedbackFormSchema.fields,
	// A page loaded before a deploy doesn't send it.
	about: FeedbackSubject.pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(FeedbackSubject.None())),
	),
	// A page loaded before a deploy may not send them.
	images: Schema.Array(ImageBytes).pipe(
		Schema.check(Schema.isMaxLength(MAX_IMAGES)),
		Schema.withDecodingDefaultKey(Effect.succeed([])),
	),
	/** The path, query and hash of the page it was sent from. Any text passes, as the server leaves a bad path out rather than lose the feedback. */
	page: Schema.OptionFromOptionalKey(Schema.String),
})

export const NewsletterFormSchema = Schema.Struct({
	email: RequiredEmailSchema,
})

export const ContactFormSchema = Schema.Struct({
	name: Schema.NonEmptyString.annotate({
		message: "Please enter your name.",
	}),
	email: RequiredEmailSchema,
	message: Schema.NonEmptyString.annotate({
		message: "Please enter a message.",
	}),
})

export type TFeedbackPayload = typeof FeedbackPayload.Type
