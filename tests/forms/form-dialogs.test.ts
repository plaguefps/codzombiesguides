import { describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Component } from "effect/ui"
import { HtmlCommand } from "effect/ui/html"
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing"
import { ToastProvider } from "effect/ui/kit"
import { expect } from "vite-plus/test"
import { AddImages, RemoveImages } from "@/forms/chosen-images"
import { ContactDialog } from "@/forms/contact-form"
import { FeedbackDialog } from "@/forms/feedback-form"
import { FormDialogEvents, FormElement } from "@/forms/form-dialog"
import { formToast } from "@/forms/form-toast"
import { imageProblems } from "@/forms/images"
import { FeedbackSubject } from "@/forms/schemas"
import { FormSubmission, SendForm } from "@/forms/send-form"

const field = (name: string) => HtmlLocator.role("textbox", { name })

const button = (name: string) => HtmlLocator.role("button", { name })

const props = { open: true, id: "dialog" }

const sent = { success: true, message: "Thanks!" }

const failed = { success: false, message: "We couldn't reach the site." }

const contactTitles = {
	sent: "Contact form submitted!",
	failed: "Failed to submit contact form!",
}

const feedbackTitles = {
	sent: "Feedback submitted successfully!",
	failed: "Failed to submit feedback!",
}

const contact = { name: "Reader", email: "reader@example.com", message: "Hello" }

const fillContact = Effect.gen(function* () {
	const scene = yield* HtmlScene.make(ContactDialog, props)

	return scene
		.type(field("Name"), contact.name)
		.type(field("Email"), contact.email)
		.type(field("Message"), contact.message)
})

describe("contact dialog", () => {
	it.effect("points out every missing field instead of sending", () =>
		Effect.gen(function* () {
			const scene = yield* HtmlScene.make(ContactDialog, props)
			scene.submit(field("Message")).expectNone()

			for (const name of ["Name", "Email", "Message"])
				scene.expect(field(name)).toHaveAttribute("aria-invalid", "true")
		}),
	)

	it.effect("sends from the keyboard while typing, then closes", () =>
		Effect.gen(function* () {
			const scene = yield* fillContact
			scene.fireDocument("keydown", { key: "Enter", ctrl: true, modal: true, editable: true })
			scene.expectExact(SendForm.make({ submission: FormSubmission.Contact(contact) }))

			scene
				.resolve(SendForm, sent)
				.sent(ToastProvider, formToast("ContactForm", sent, contactTitles))
				.emitted(FormDialogEvents.RequestedClose())
		}),
	)

	it.effect("stays open with what was typed when sending fails", () =>
		Effect.gen(function* () {
			const scene = yield* fillContact
			scene.submit(field("Message"))
			scene
				.resolve(SendForm, failed)
				.sent(ToastProvider, formToast("ContactForm", failed, contactTitles))
			expect(scene.current.emitted).toEqual([])
			scene.expect(field("Message")).toHaveValue(contact.message)
		}),
	)

	it.effect("takes no images", () =>
		Effect.gen(function* () {
			const scene = yield* HtmlScene.make(ContactDialog, props)
			scene.expect(HtmlLocator.label("Add images")).toBeAbsent()
		}),
	)

	it.effect("cancels, and is empty the next time it opens", () =>
		Effect.gen(function* () {
			const scene = yield* fillContact
			scene.click(button("Cancel")).emitted(FormDialogEvents.RequestedClose())
			scene.props({ ...props, open: false }).props(props)
			scene.expect(field("Name")).toHaveValue("")
			scene.expect(field("Message")).toHaveValue("")
		}),
	)
})

describe("feedback dialog", () => {
	it.effect("needs a message but no email", () =>
		Effect.gen(function* () {
			const scene = yield* HtmlScene.make(FeedbackDialog, props)
			scene.submit(field("Message")).expectNone()
			scene.expect(field("Message")).toHaveAttribute("aria-invalid", "true")
			scene.expect(field("Email (optional)")).toHaveAttribute("aria-invalid", "false")

			scene.type(field("Message"), "More maps").submit(field("Message"))
			scene.expectExact(
				SendForm.make({
					submission: FormSubmission.Feedback({
						title: "Feedback Form Submission",
						email: "",
						feedback: "More maps",
						about: FeedbackSubject.None(),
						images: [],
					}),
				}),
			)
			scene
				.resolve(SendForm, sent)
				.sent(ToastProvider, formToast("FeedbackForm", sent, feedbackTitles))
				.emitted(FormDialogEvents.RequestedClose())
		}),
	)

	const passage = FeedbackSubject.Passage({ text: "Turn on teh power.", headingId: "power" })

	it.effect("shows the passage it is about and sends it beside the message", () =>
		Effect.gen(function* () {
			const scene = yield* HtmlScene.make(FeedbackDialog, { ...props, about: passage })
			const card = HtmlLocator.role("group", { name: "About this passage" })
			scene.expect(card).toHaveText(/Turn on teh power\./)
			scene.expect(field("Message")).toHaveValue("")

			scene.type(field("Message"), "A typo").submit(field("Message"))
			scene.expectExact(
				SendForm.make({
					submission: FormSubmission.Feedback({
						title: "Feedback Form Submission",
						email: "",
						feedback: "A typo",
						about: passage,
						images: [],
					}),
				}),
			)
			scene
				.resolve(SendForm, failed)
				.sent(ToastProvider, formToast("FeedbackForm", failed, feedbackTitles))
			scene.expect(card).toExist()
		}),
	)

	it.effect("shows the image it is about", () =>
		Effect.gen(function* () {
			const scene = yield* HtmlScene.make(FeedbackDialog, {
				...props,
				about: FeedbackSubject.Image({
					src: "/content/box.webp",
					caption: "The mystery box",
					headingId: null,
				}),
			})

			const card = HtmlLocator.role("group", { name: "About this image" })
			scene.expect(card).toHaveText(/The mystery box/)
		}),
	)

	it.effect("leaves the passage out on request and keeps the message", () =>
		Effect.gen(function* () {
			const scene = yield* HtmlScene.make(FeedbackDialog, { ...props, about: passage })
			scene.type(field("Message"), "More maps").click(button("Remove this passage"))
			scene.emitted(FormDialogEvents.RemovedSubject())
			scene.resolve(
				HtmlCommand.focus(FormElement, () => Component.noop),
				{ found: true },
			)
			scene.props({ ...props, about: FeedbackSubject.None() })

			scene.expect(button("Remove this passage")).toBeAbsent()
			scene.expect(field("Message")).toHaveValue("More maps")
		}),
	)

	const image = { name: "wrong-marker.png", url: "blob:1" }

	const file = new File(["image"], image.name, { type: "image/png" })

	it.effect("shows the images that were chosen and sends them, again after a failure", () =>
		Effect.gen(function* () {
			const scene = yield* HtmlScene.make(FeedbackDialog, props)
			scene.change(HtmlLocator.label("Add images"), { files: [file] })
			scene
				.expectExact(AddImages.make({ files: [file] }))
				.resolve(AddImages, { images: [image], problem: null })
			scene.expect(HtmlLocator.role("img", { name: image.name })).toHaveAttribute("src", image.url)
			scene.type(field("Message"), "Look")

			const send = SendForm.make({
				submission: FormSubmission.Feedback({
					title: "Feedback Form Submission",
					email: "",
					feedback: "Look",
					about: FeedbackSubject.None(),
					images: [image.url],
				}),
			})

			scene.submit(field("Message")).expectExact(send).resolve(SendForm, failed)
			scene.sent(ToastProvider, formToast("FeedbackForm", failed, feedbackTitles))
			scene.expect(field("Message")).toHaveValue("Look")
			scene.submit(field("Message")).expectExact(send).resolve(SendForm, sent)
			scene
				.sent(ToastProvider, formToast("FeedbackForm", sent, feedbackTitles))
				.emitted(FormDialogEvents.RequestedClose())

			// Their previews are released with the form.
			scene.props({ ...props, open: false })
			scene
				.expectExact(RemoveImages.make({ urls: [image.url] }))
				.resolve(RemoveImages, Component.noop)
				.props(props)
			scene.expect(HtmlLocator.role("img", { name: image.name })).toBeAbsent()
		}),
	)

	it.effect("takes an image out again, and says why a file wasn't added", () =>
		Effect.gen(function* () {
			const scene = yield* HtmlScene.make(FeedbackDialog, props)
			scene
				.change(HtmlLocator.label("Add images"), { files: [file] })
				.resolve(AddImages, { images: [image], problem: imageProblems.tooLarge })
			scene.expect(HtmlLocator.role("alert")).toHaveText(imageProblems.tooLarge)

			scene
				.click(button("Remove image 1"))
				.resolve(RemoveImages, Component.noop)
				.resolve(
					HtmlCommand.focus(FormElement, () => Component.noop),
					{ found: true },
				)
			scene.expect(HtmlLocator.role("img", { name: image.name })).toBeAbsent()
			scene.expect(HtmlLocator.role("alert")).toBeAbsent()
		}),
	)

	it.effect("takes a pasted screenshot, but no picture that comes with copied text", () =>
		Effect.gen(function* () {
			const scene = yield* HtmlScene.make(FeedbackDialog, props)
			scene.fire(field("Message"), "paste", { text: "Cells", files: [file] }).expectIgnored()
			scene.fire(field("Message"), "paste", { text: "", files: [file] })
			scene
				.expectExact(AddImages.make({ files: [file] }))
				.resolve(AddImages, { images: [image], problem: null })
			scene.expect(HtmlLocator.role("img", { name: image.name })).toExist()
		}),
	)
})
