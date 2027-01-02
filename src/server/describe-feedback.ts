import type { FeedbackFormSchema } from "@/forms/schemas"
import { Array as Arr, Option, pipe, String as Str } from "effect"
import { FeedbackSubject } from "@/forms/schemas"

export type Feedback = typeof FeedbackFormSchema.Type & {
	/** The page it was sent from. */
	readonly page: Option.Option<URL>
	/** The addresses of its images in Linear. */
	readonly images: ReadonlyArray<string>
	/** How many images it came with that Linear didn't take. */
	readonly lostImages: number
}

/**
 * Text on one line, with nothing Markdown reads as its own, so it can't end the quote or the link it
 * is put in. A dot or a dash only matters at the start of the line.
 */
const plainLine = (text: string) =>
	pipe(
		text,
		Str.replace(/[\s\u0085]+/g, " "),
		Str.trim,
		Str.replace(/[\\`*_~[\]<>()#|!&:@]/g, "\\$&"),
		Str.replace(/^(\d*)([-+.=])/, "$1\\$2"),
	)

/** What the feedback is about, as Markdown before the visitor's message. */
const describeSubject = (about: FeedbackSubject, page: Option.Option<URL>) =>
	FeedbackSubject.match(about, {
		None: () => "",
		Passage: ({ text }) => `> ${plainLine(text)}\n\n`,
		Image: ({ src, caption }) => {
			const name = plainLine(caption ?? src)

			return Option.match(page, {
				onNone: () => `Image: ${name}\n\n`,
				onSome: page => `Image: [${name}](<${new URL(src, page).href}>)\n\n`,
			})
		},
	})

/** The page's address at the heading the feedback is about, or as the visitor had it. */
const addressOf = (about: FeedbackSubject, page: URL) => {
	if (FeedbackSubject.guards.None(about) || about.headingId === null) return page.href

	const heading = new URL(page)
	heading.hash = about.headingId

	return heading.href
}

/** The description of the issue made from feedback, in Markdown. */
export const describeFeedback = ({
	feedback,
	email,
	about,
	page,
	images,
	lostImages,
}: Feedback) => {
	const context = [
		...Option.match(page, {
			onNone: () => [],
			onSome: page => [`Page: <${addressOf(about, page)}>`],
		}),
		...(email === undefined || email === "" ? [] : [`Contact: ${email}`]),
	]

	const message = Arr.join(
		[
			`${describeSubject(about, page)}${feedback}`,
			...Arr.map(images, (url, index) => `![Image ${index + 1}](<${url}>)`),
			...(lostImages === 0 ? [] : [`Images that could not be uploaded: ${lostImages}`]),
		],
		"\n\n",
	)

	return Arr.isReadonlyArrayEmpty(context)
		? message
		: `${message}\n\n---\n${Arr.join(context, "\n\n")}`
}
