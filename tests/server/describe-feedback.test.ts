import { Option } from "effect"
import { describe, expect, test } from "vite-plus/test"
import { FeedbackSubject } from "@/forms/schemas"
import { describeFeedback, type Feedback } from "@/server/describe-feedback"

const page = Option.some(new URL("https://example.com/relics/bo6/crown"))

const describeAbout = (about: FeedbackSubject, rest: Partial<Feedback> = {}) =>
	describeFeedback({ title: "Feedback", feedback: "A typo.", about, page, ...rest })

const passage = (text: string) => FeedbackSubject.Passage({ text, headingId: null })

describe("the description of feedback", () => {
	test.each([
		["a second line", "one\n\ntwo", "> one two"],
		["another way to end a line", "one\r\u2028\u2029\u0085two", "> one two"],
		["a heading", "# one", "> \\# one"],
		["a link", "[one](https://evil.example)", "> \\[one\\]\\(https\\://evil.example\\)"],
		["a bare link", "https://evil.example", "> https\\://evil.example"],
		["an image", "![one](/a.png)", "> \\!\\[one\\]\\(/a.png\\)"],
		["a mention", "@reader", "> \\@reader"],
		["HTML", "<b>one</b>", "> \\<b\\>one\\</b\\>"],
		["a code fence", "``` one", "> \\`\\`\\` one"],
		["an escape", "\\[one", "> \\\\\\[one"],
		["a list", "- one", "> \\- one"],
		["a numbered list", "1. one", "> 1\\. one"],
	])("keeps %s inside the quote as plain text", (_, text, quote) => {
		expect(describeAbout(passage(text))).toBe(
			`${quote}\n\nA typo.\n\n---\nPage: <https://example.com/relics/bo6/crown>`,
		)
	})

	test("keeps an image's caption inside its link", () => {
		const about = FeedbackSubject.Image({
			src: "/content/box.webp",
			caption: "](https://evil.example)\n# Box",
			headingId: "the-box",
		})

		expect(describeAbout(about)).toBe(
			"Image: [\\]\\(https\\://evil.example\\) \\# Box](<https://example.com/content/box.webp>)\n\nA typo.\n\n---\nPage: <https://example.com/relics/bo6/crown#the-box>",
		)
	})

	test("still names the image when the page is unknown", () => {
		const about = FeedbackSubject.Image({
			src: "/content/box.webp",
			caption: null,
			headingId: "the-box",
		})

		expect(describeAbout(about, { page: Option.none() })).toBe(
			"Image: /content/box.webp\n\nA typo.",
		)
	})
})
