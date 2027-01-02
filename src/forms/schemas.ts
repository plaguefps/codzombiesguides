import { Schema } from "effect"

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

export const FeedbackFormSchema = Schema.Struct({
	title: Schema.NonEmptyString,
	email: OptionalEmailSchema,
	feedback: Schema.NonEmptyString.annotate({
		message: "Feedback is required.",
	}),
})

export const FeedbackPayload = Schema.Struct({
	...FeedbackFormSchema.fields,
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
